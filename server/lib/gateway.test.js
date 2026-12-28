// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { _resetSession, analizar, gatewayConfigured } from './gateway.js';

const ENV_KEYS = [
  'BRIDGE_GUARD_URL',
  'BRIDGE_GUARD_EMAIL',
  'BRIDGE_GUARD_PASSWORD',
];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

const configure = () => {
  process.env.BRIDGE_GUARD_URL = 'http://bg.test:4001';
  process.env.BRIDGE_GUARD_EMAIL = 'svc@x.com';
  process.env.BRIDGE_GUARD_PASSWORD = 'pw';
};

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  _resetSession();
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const loginRes = res(200, { access_token: 'tok-1' });
const analRes = res(200, {
  response: 'answer',
  ruta: 'CLOUD',
  classification: 'VERDE',
  motivoClasificacion: 'generic',
  offlineMode: false,
});

describe('gateway client', () => {
  it('reports unconfigured without env vars', () => {
    expect(gatewayConfigured()).toBe(false);
  });

  it('503s when not configured', async () => {
    await expect(analizar('q', { fetchImpl: async () => {} })).rejects.toMatchObject(
      { status: 503 },
    );
  });

  it('logs in, calls analizar, caches the token', async () => {
    configure();
    const calls = [];
    const fetchImpl = async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith('/api/auth/login')) return loginRes;
      return analRes;
    };
    const r1 = await analizar('hello', { fetchImpl });
    const r2 = await analizar('again', { fetchImpl });
    expect(r1.ruta).toBe('CLOUD');
    // 1 login + 2 analizar — token cached between calls
    expect(calls.filter((c) => c.url.endsWith('login'))).toHaveLength(1);
    expect(calls.filter((c) => c.url.endsWith('analizar'))).toHaveLength(2);
    expect(
      calls.find((c) => c.url.endsWith('analizar')).opts.headers.authorization,
    ).toBe('Bearer tok-1');
  });

  it('re-logins and retries once on 401', async () => {
    configure();
    let calls = 0;
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/auth/login')) {
        calls++;
        return res(200, { access_token: `tok-${calls}` });
      }
      return calls === 1 ? res(401, {}) : analRes;
    };
    const r = await analizar('q', { fetchImpl });
    expect(r.response).toBe('answer');
    expect(calls).toBe(2); // fresh login after the 401
  });

  it('maps a downstream failure to 502', async () => {
    configure();
    const fetchImpl = async (url) =>
      url.endsWith('login') ? loginRes : res(500, { error: 'boom' });
    await expect(analizar('q', { fetchImpl })).rejects.toMatchObject({
      status: 502,
    });
  });
});
