// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { closeDb, openDb } from './db.js';
import {
  aprobarRegla,
  listReglas,
  proponerRegla,
  rechazarRegla,
} from './models/reglas.model.js';

// Full SPEC-09 flow: propose → approve (HITL role) → doc materialized
// tipo='regla' → reindexed → visible to retrieval. Reindex is
// injected so the suite never calls Ollama.

let db;
let server;
let port;
let TOKEN_ADMIN;
let TOKEN_BUYER;

const fakeReindex = async () => ({ indexed: [], skipped: [], removed: 0 });

const login = async (email, password) => {
  const res = await fetch(`http://localhost:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return (await res.json()).access_token;
};

const call = async (method, path, { token = TOKEN_ADMIN, body } = {}) => {
  const res = await fetch(`http://localhost:${port}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

beforeAll(async () => {
  db = await openDb({ searchPath: 't_reglas' });
  const app = await createApp();
  await new Promise((r) => {
    server = app.listen(0, () => {
      port = server.address().port;
      r();
    });
  });
  TOKEN_ADMIN = await login('admin@mercadorai.com', 'demo-admin-2026');
  TOKEN_BUYER = await login('buyer@mercadorai.com', 'demo-buyer-2026');
});

afterAll(async () => {
  server?.close();
  await closeDb(true);
});

describe('reglas model', () => {
  let v1id;
  it('propose → version 1 propuesta; same slug → version+1, never edits in place', async () => {
    const v1 = await proponerRegla(db, {
      slug: 'buffer-lacteos',
      descripcion: 'Lacteos need +2d buffer before weekend',
      usuarioId: 3,
    });
    v1id = v1.id;
    expect(v1).toMatchObject({ slug: 'buffer-lacteos', version: 1, estado: 'propuesta' });
    const v2 = await proponerRegla(db, {
      slug: 'buffer-lacteos',
      descripcion: 'Lacteos need +3d buffer before weekend',
      usuarioId: 3,
    });
    expect(v2.version).toBe(2);
    // the v1 row is untouched
    const old = await db.get('SELECT descripcion, estado FROM reglas_negocio WHERE id = ?', [v1.id]);
    expect(old.estado).toBe('propuesta');
    expect(old.descripcion).toContain('+2d');
    const list = await listReglas(db, { estado: 'propuesta' });
    expect(list.find((r) => r.slug === 'buffer-lacteos').version).toBe(2);
  });

  it('approve → aprobada + doc materialized aprobado + reindex + older version deprecada', async () => {
    const r = await aprobarRegla(db, { id: v1id, usuarioId: 3, reindex: fakeReindex });
    // v1 of buffer-lacteos — a v2 propuesta already exists, approving
    // the older version is still allowed (it's still propuesta)
    expect(r.status).toBe(200);
    expect(r.doc).toBe('created');
    const regla = await db.get('SELECT estado, aprobada_por FROM reglas_negocio WHERE id = ?', [v1id]);
    expect(regla.estado).toBe('aprobada');
    expect(regla.aprobada_por).toBe(3);
    const doc = await db.get(
      "SELECT tipo, estado, contenido_md, contenido_hash FROM knowledge_docs WHERE slug = 'regla-buffer-lacteos'",
    );
    expect(doc).toMatchObject({ tipo: 'regla', estado: 'aprobado' });
    expect(doc.contenido_md).toContain('+2d buffer');
    expect(doc.contenido_hash).toMatch(/^[0-9a-f]{64}$/);

    // approving v2 refreshes the doc and deprecates v1
    const v2 = await db.get("SELECT id FROM reglas_negocio WHERE slug = 'buffer-lacteos' AND version = 2");
    const r2 = await aprobarRegla(db, { id: v2.id, usuarioId: 3, reindex: fakeReindex });
    expect(r2.doc).toBe('updated');
    const v1 = await db.get('SELECT estado FROM reglas_negocio WHERE id = ?', [v1id]);
    expect(v1.estado).toBe('deprecada');
    const doc2 = await db.get("SELECT contenido_md FROM knowledge_docs WHERE slug = 'regla-buffer-lacteos'");
    expect(doc2.contenido_md).toContain('+3d buffer');
  });

  it('reject → rechazada and NO doc materializes', async () => {
    const p = await proponerRegla(db, {
      slug: 'regla-rechazada',
      descripcion: 'a rule destined for rejection',
      usuarioId: 3,
    });
    const r = await rechazarRegla(db, { id: p.id, usuarioId: 3 });
    expect(r.status).toBe(200);
    expect((await db.get('SELECT estado FROM reglas_negocio WHERE id = ?', [p.id])).estado).toBe('rechazada');
    expect(
      await db.get("SELECT id FROM knowledge_docs WHERE slug = 'regla-regla-rechazada'"),
    ).toBeUndefined();
  });

  it('only propuesta transitions — 409 on terminal states', async () => {
    const r = await aprobarRegla(db, { id: v1id, usuarioId: 3, reindex: fakeReindex });
    expect(r.status).toBe(409); // v1 was deprecated above
    expect(await aprobarRegla(db, { id: 99999, usuarioId: 3, reindex: fakeReindex })).toMatchObject({
      status: 404,
    });
  });
});

describe('reglas API', () => {
  it('GET list + estado filter, auth required', async () => {
    expect((await call('GET', '/api/reglas', { token: null })).status).toBe(401);
    const { status, body } = await call('GET', '/api/reglas');
    expect(status).toBe(200);
    expect(body.items.length).toBeGreaterThan(0);
    const ap = await call('GET', '/api/reglas?estado=aprobada');
    expect(ap.body.items.every((r) => r.estado === 'aprobada')).toBe(true);
    expect((await call('GET', '/api/reglas?estado=x')).status).toBe(400);
  });

  it('POST propose validates with zod → 422; any authed user can propose', async () => {
    const bad = await call('POST', '/api/reglas', { body: { slug: 'X', descripcion: 'short' } });
    expect(bad.status).toBe(422);
    const ok = await call('POST', '/api/reglas', {
      token: TOKEN_BUYER,
      body: {
        slug: 'buyer-propuesta',
        descripcion: 'buyer-proposed rule about lead times',
        evidencia: { observaciones: 3 },
      },
    });
    expect(ok.status).toBe(201);
    expect(ok.body.estado).toBe('propuesta');
  });

  it('PATCH creates version+1 propuesta (no in-place edit)', async () => {
    const base = await db.get("SELECT id, version FROM reglas_negocio WHERE slug = 'buyer-propuesta'");
    const r = await call('PATCH', `/api/reglas/${base.id}`, {
      token: TOKEN_BUYER,
      body: { descripcion: 'amended buyer proposal about lead times' },
    });
    expect(r.status).toBe(201);
    expect(r.body.version).toBe(base.version + 1);
    expect((await call('PATCH', '/api/reglas/99999', { body: { descripcion: 'x'.repeat(20) } })).status).toBe(404);
  });

  it('approve/reject gated to ADMIN|APROBADOR → 403 for BUYER', async () => {
    const p = await proponerRegla(db, {
      slug: 'gate-check',
      descripcion: 'only approvers may transition me',
      usuarioId: 3,
    });
    expect(
      (await call('POST', `/api/reglas/${p.id}/aprobar`, { token: TOKEN_BUYER })).status,
    ).toBe(403);
    expect(
      (await call('POST', `/api/reglas/${p.id}/rechazar`, { token: TOKEN_BUYER })).status,
    ).toBe(403);
    const ok = await call('POST', `/api/reglas/${p.id}/rechazar`);
    expect(ok.status).toBe(200);
  });
});
