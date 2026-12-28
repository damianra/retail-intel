// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  adminUrl,
  ensureDatabase,
  ensureRole,
  grantReadOnly,
  raizTarget,
} from './initdb.js';

const { Client } = pg;
const PROBE_DB = 't_initdb_probe';
const PROBE_ROLE = 't_ro_probe';

const client = new Client({ connectionString: adminUrl() });
await client.connect();

// Same DB initdb grants on — the RAIZ database itself.
const raiz = raizTarget();
const raizClient = new Client({
  connectionString: (() => {
    const u = new URL(adminUrl());
    u.hostname = raiz.host;
    u.port = raiz.port;
    u.pathname = `/${raiz.dbname}`;
    return u.toString();
  })(),
});
await raizClient.connect();

afterAll(async () => {
  await raizClient.query(`DROP OWNED BY ${PROBE_ROLE} CASCADE`).catch(() => {});
  await raizClient.end();
  await client.query(`DROP DATABASE IF EXISTS ${PROBE_DB}`);
  await client.query(`DROP ROLE IF EXISTS ${PROBE_ROLE}`);
  await client.end();
});

describe('initdb', () => {
  it('adminUrl falls back to the dev maintenance DB', () => {
    expect(adminUrl()).toContain('/postgres');
  });

  it('raizTarget parses DATABASE_URL_RAIZ into user/pass/db', () => {
    expect(raiz.dbname).toBe('mercadoraiz-db');
    expect(raiz.user).toBe('retail_intel_ro');
    expect(raiz.password).toBeTruthy();
    expect(raiz.host).toBe('localhost');
  });

  it('ensureDatabase creates once and is idempotent', async () => {
    expect(await ensureDatabase(client, PROBE_DB)).toBe(true);
    expect(await ensureDatabase(client, PROBE_DB)).toBe(false);
  });

  it('ensureRole creates once and re-asserts the password', async () => {
    await ensureRole(client, PROBE_ROLE, 'pw-one');
    await ensureRole(client, PROBE_ROLE, 'pw-two');
    const { rows } = await client.query(
      'SELECT rolcanlogin FROM pg_roles WHERE rolname = $1',
      [PROBE_ROLE],
    );
    expect(rows[0].rolcanlogin).toBe(true);
  });

  it('grantReadOnly leaves the role able to SELECT existing tables', async () => {
    await grantReadOnly(raizClient, {
      dbname: raiz.dbname,
      role: PROBE_ROLE,
      ownerRole: 'mercadoraiz',
    });
    const { rows } = await raizClient.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND has_table_privilege($1, 'public.' || table_name, 'SELECT')
       LIMIT 1`,
      [PROBE_ROLE],
    );
    expect(rows.length).toBe(1);
  });

  it('rejects unsafe identifiers', async () => {
    await expect(ensureDatabase(client, 'bad;drop')).rejects.toThrow();
    await expect(ensureRole(client, 'ro x', 'pw')).rejects.toThrow();
  });
});
