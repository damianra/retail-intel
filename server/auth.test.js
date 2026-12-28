// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { closeAuthDb, closeDb, closeRaizDb, openDb } from './db.js';
import { requireRole } from './middleware/auth.js';

// The singleton in openDb({searchPath:'t_auth'}) is what createApp's
// internal openDb returns — refresh_tokens/auth_lockout land in this
// isolated schema while `usuarios` reads go to real mercadoraiz-db.
await openDb({ searchPath: 't_auth' });
afterAll(async () => {
  await closeAuthDb();
  await closeRaizDb();
  await closeDb(true);
});

const ADMIN = { email: 'admin@mercadorai.com', password: 'demo-admin-2026' };

const withServer = async (fn) => {
  const app = await createApp();
  const server = app.listen(0);
  try {
    await fn(server.address().port);
  } finally {
    server.close();
  }
};

const post = async (port, path, body, headers = {}) => {
  const res = await fetch(`http://localhost:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
};

const cookieVal = (headers, name) =>
  headers
    .getSetCookie()
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    .slice(name.length + 1);

describe('/api/auth (SPEC-11)', () => {
  it('login → token + refresh/csrf cookies; /me returns the user', async () => {
    await withServer(async (port) => {
      const res = await post(port, '/api/auth/login', ADMIN);
      expect(res.status).toBe(200);
      expect(res.body.usuario).toMatchObject({ email: ADMIN.email, rol: 'ADMIN' });
      expect(res.body.access_token).toBeTruthy();
      expect(cookieVal(res.headers, 'ri_refresh')).toContain('.');
      expect(cookieVal(res.headers, 'ri_csrf')).toBeTruthy();
      const refreshCookie = res.headers
        .getSetCookie()
        .find((c) => c.startsWith('ri_refresh='));
      expect(refreshCookie).toContain('HttpOnly');
      expect(refreshCookie).toContain('SameSite=Strict');
      expect(refreshCookie).toContain('Path=/api/auth');

      const me = await fetch(`http://localhost:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${res.body.access_token}` },
      });
      expect(me.status).toBe(200);
      expect((await me.json()).usuario.email).toBe(ADMIN.email);
    });
  });

  it('bad payload → 400; wrong password → 401 + lockout counter grows', async () => {
    const db = await openDb();
    await withServer(async (port) => {
      expect((await post(port, '/api/auth/login', {})).status).toBe(400);
      const bad = await post(port, '/api/auth/login', {
        email: ADMIN.email,
        password: 'wrong-password',
      });
      expect(bad.status).toBe(401);
      expect(bad.body.error).toBe('invalid credentials');
      const lock = await db.get(
        'SELECT * FROM auth_lockout WHERE email = ?',
        [ADMIN.email],
      );
      expect(lock.intentos).toBeGreaterThanOrEqual(1);
      // unknown email → same generic 401 (no user oracle)
      const unknown = await post(port, '/api/auth/login', {
        email: 'nobody@nowhere.com',
        password: 'whatever-1234',
      });
      expect(unknown.status).toBe(401);
      expect(unknown.body.error).toBe('invalid credentials');
    });
  });

  it('refresh rotates the pair; replaying the old token revokes the family', async () => {
    await withServer(async (port) => {
      const login = await post(port, '/api/auth/login', ADMIN);
      const refresh1 = cookieVal(login.headers, 'ri_refresh');
      const csrf1 = cookieVal(login.headers, 'ri_csrf');
      expect(refresh1).toBeTruthy();

      const r2 = await post(
        port,
        '/api/auth/refresh',
        undefined,
        { cookie: `ri_refresh=${refresh1}`, 'x-csrf-token': csrf1 },
      );
      expect(r2.status).toBe(200);
      expect(r2.body.access_token).toBeTruthy();
      const refresh2 = cookieVal(r2.headers, 'ri_refresh');
      const csrf2 = cookieVal(r2.headers, 'ri_csrf');
      expect(refresh2).not.toBe(refresh1);

      // Replay the old token → reuse detected → family revoked,
      // so even the CURRENT token is now dead.
      const replay = await post(
        port,
        '/api/auth/refresh',
        undefined,
        { cookie: `ri_refresh=${refresh1}`, 'x-csrf-token': csrf1 },
      );
      expect(replay.status).toBe(401);
      const after = await post(
        port,
        '/api/auth/refresh',
        undefined,
        { cookie: `ri_refresh=${refresh2}`, 'x-csrf-token': csrf2 },
      );
      expect(after.status).toBe(401);
    });
  });

  it('logout revokes the refresh (csrf-checked) and clears cookies', async () => {
    await withServer(async (port) => {
      const login = await post(port, '/api/auth/login', ADMIN);
      const refresh = cookieVal(login.headers, 'ri_refresh');
      const csrf = cookieVal(login.headers, 'ri_csrf');
      // wrong csrf → 403
      const bad = await post(
        port,
        '/api/auth/logout',
        undefined,
        { cookie: `ri_refresh=${refresh}`, 'x-csrf-token': 'nope' },
      );
      expect(bad.status).toBe(403);
      const out = await post(
        port,
        '/api/auth/logout',
        undefined,
        { cookie: `ri_refresh=${refresh}`, 'x-csrf-token': csrf },
      );
      expect(out.status).toBe(200);
      const after = await post(
        port,
        '/api/auth/refresh',
        undefined,
        { cookie: `ri_refresh=${refresh}`, 'x-csrf-token': csrf },
      );
      expect(after.status).toBe(401);
    });
  });

  it('refresh without csrf → 403; without cookie → 401', async () => {
    await withServer(async (port) => {
      const login = await post(port, '/api/auth/login', ADMIN);
      const refresh = cookieVal(login.headers, 'ri_refresh');
      const noCsrf = await post(
        port,
        '/api/auth/refresh',
        undefined,
        { cookie: `ri_refresh=${refresh}` },
      );
      expect(noCsrf.status).toBe(403);
      expect((await post(port, '/api/auth/refresh', undefined)).status).toBe(401);
    });
  });

  it('a tampered or stale token_version → 401', async () => {
    const { firmarAccessToken } = await import('./models/auth.model.js');
    await withServer(async (port) => {
      const res = await post(port, '/api/auth/login', ADMIN);
      const me = await fetch(`http://localhost:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${res.body.access_token}` },
      });
      expect(me.status).toBe(200);
      // token with a future token_version → usuarioParaToken rejects
      const fake = await firmarAccessToken({ id: 3, rol: 'ADMIN', token_version: 99 });
      const stale = await fetch(`http://localhost:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${fake}` },
      });
      expect(stale.status).toBe(401);
      const garbage = await fetch(`http://localhost:${port}/api/auth/me`, {
        headers: { Authorization: 'Bearer not.a.jwt' },
      });
      expect(garbage.status).toBe(401);
    });
  });
});

describe('requireRole', () => {
  it('403 when the role is not allowed; next() when it is', () => {
    const res = {
      status(s) {
        this.s = s;
        return this;
      },
      json(o) {
        this.body = o;
        return this;
      },
    };
    let called = false;
    requireRole('ADMIN', 'GERENTE')(
      { usuario: { rol: 'BUYER' } },
      res,
      () => (called = true),
    );
    expect(called).toBe(false);
    expect(res.s).toBe(403);
    requireRole('ADMIN', 'GERENTE')(
      { usuario: { rol: 'ADMIN' } },
      res,
      () => (called = true),
    );
    expect(called).toBe(true);
  });
});
