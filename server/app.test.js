// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { closeDb, closeRadarDb, closeRaizDb, openDb } from './db.js';

// Own schema so createApp's internal openDb does not write into the
// public schema of retail_intel_test.
await openDb({ searchPath: 't_app' });
afterAll(async () => {
  await closeRadarDb();
  await closeRaizDb();
  await closeDb(true);
});

const withServer = async (fn) => {
  const app = await createApp();
  const server = app.listen(0);
  try {
    await fn(server.address().port);
  } finally {
    server.close();
  }
};

describe('api base', () => {
  it('GET /api/health answers ok', async () => {
    await withServer(async (port) => {
      const res = await fetch(`http://localhost:${port}/api/health`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    });
  });

  it('GET /api/info reports service + db up', async () => {
    await withServer(async (port) => {
      const res = await fetch(`http://localhost:${port}/api/info`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ service: 'retail-intel', api: 'up', db: 'up' });
      expect(body.time).toBeTruthy();
    });
  });

  it('unknown /api route returns JSON 404', async () => {
    await withServer(async (port) => {
      const res = await fetch(`http://localhost:${port}/api/no-existe`);
      expect(res.status).toBe(404);
    });
  });
});

describe('security', () => {
  it('security headers present on every response', async () => {
    await withServer(async (port) => {
      const res = await fetch(`http://localhost:${port}/api/health`);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBeTruthy();
    });
  });

  it('rate limit: excess POSTs get 429; GETs stay free', async () => {
    await withServer(async (port) => {
      const post = () =>
        fetch(`http://localhost:${port}/api/info`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
      let last;
      for (let i = 0; i < 21; i++) last = await post();
      expect(last.status).toBe(429);
      const res = await fetch(`http://localhost:${port}/api/health`);
      expect(res.status).toBe(200);
    });
  });
});
