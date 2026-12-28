import pg from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedData } from './seed-data.js';
import { seedKnowledgeDocs } from './knowledge.js';

const { Pool } = pg;

// COUNT(*) and SUM(int) come back as bigint → node-pg returns strings.
// Parse to number: the domain never exceeds 2^53.
pg.types.setTypeParser(20, (v) => parseInt(v, 10)); // int8

const here = dirname(fileURLToPath(import.meta.url));
let state; // { pool, prepare, get, all, run, tx }
let opening; // memoized promise — prevents double pools on concurrent imports

const isTest = () => process.env.VITEST || process.env.NODE_ENV === 'test';

// Connection: tests prefer DATABASE_URL_INTEL_TEST and default to the
// sibling -test DB (never the dev DB); runtime prefers
// DATABASE_URL_INTEL.
export function connectionString() {
  // `||` and not `??`: a .env with `DATABASE_URL_INTEL=` empty must
  // fall to the default, not hand '' to the Pool (which would fall
  // back to libpq defaults).
  if (isTest()) {
    return (
      process.env.DATABASE_URL_INTEL_TEST ||
      'postgres://mercadoraiz:dev-local-2026@localhost:5432/retail_intel_test'
    );
  }
  return (
    process.env.DATABASE_URL_INTEL ||
    'postgres://mercadoraiz:dev-local-2026@localhost:5432/retail_intel'
  );
}

// Only safe identifiers allowed as schema names (tests).
const IDENT_RE = /^[a-z][a-z0-9_]*$/;

// Translates '?' placeholders (SQLite style, used by models) to
// '$1..$n'. Respects single-quoted literals — a '?' inside a string
// is not a placeholder.
// Known limitation: does not recognize '?' inside SQL comments,
// "..." identifiers, dollar-quoting or the jsonb ? operator — no
// domain query uses those forms; if one ever does, write the $n
// literally and skip prepare/run/get.
function toPostgres(sql) {
  let i = 0;
  let out = '';
  let inQuote = false;
  for (const ch of sql) {
    if (ch === "'") inQuote = !inQuote;
    out += ch === '?' && !inQuote ? `$${++i}` : ch;
  }
  return out;
}

const wrap = (queryFn) => ({
  query: (sql, params = []) => queryFn(toPostgres(sql), params),
  prepare: (sql) => {
    const pgSql = toPostgres(sql);
    return {
      get: async (...params) => (await queryFn(pgSql, params)).rows[0],
      all: async (...params) => (await queryFn(pgSql, params)).rows,
      // INSERT with RETURNING yields its rows in `rows`; `changes` is
      // rowCount (better-sqlite3's changes equivalent).
      run: async (...params) => {
        const r = await queryFn(pgSql, params);
        return { changes: r.rowCount, rows: r.rows, lastInsertRowid: r.rows[0]?.id };
      },
    };
  },
  get: async (sql, params = []) => (await queryFn(toPostgres(sql), params)).rows[0],
  all: async (sql, params = []) => (await queryFn(toPostgres(sql), params)).rows,
  run: async (sql, params = []) => {
    const r = await queryFn(toPostgres(sql), params);
    return { changes: r.rowCount, rows: r.rows, lastInsertRowid: r.rows[0]?.id };
  },
});

/**
 * Singleton pool over Postgres. `openDb()` opens the pool, applies
 * schema.sql (idempotent) and runs the seed for empty tables.
 *
 * Tests: `openDb({ searchPath: 't_xxx' })` creates/uses an isolated
 * schema inside retail_intel_test — the old ':memory:' per file.
 * `closeDb(true)` drops it.
 */
export async function openDb({ searchPath, connString, withSeed = true } = {}) {
  if (state) return state;
  opening ??= (async () => {
    if (searchPath && !IDENT_RE.test(searchPath)) {
      throw new Error(`invalid searchPath: ${searchPath}`);
    }
    const pool = new Pool({
      connectionString: connString ?? connectionString(),
      // `,public` keeps extension types (vector) and shared objects
      // resolvable inside the isolated test schema.
      ...(searchPath ? { options: `-c search_path=${searchPath},public` } : {}),
    });
    // DDL lock (advisory, cluster-wide): tests open parallel schemas
    // and closeDb drops them with CASCADE — a concurrent DROP can
    // break another session's schema.sql ("could not open relation
    // with OID" resolving constraints in pg_constraint). The lock
    // serializes initial DDL and drops across all pools. In prod it
    // is a practical no-op (one pool, one openDb).
    const DDL_LOCK_KEY = 0x52494c44; // 'RILD'
    const ddlClient = await pool.connect();
    try {
      await ddlClient.query('SELECT pg_advisory_lock($1)', [DDL_LOCK_KEY]);
      if (searchPath) {
        await ddlClient.query(`CREATE SCHEMA IF NOT EXISTS ${searchPath}`);
      }
      const schemaPath = join(here, 'schema.sql');
      if (existsSync(schemaPath)) {
        await ddlClient.query(readFileSync(schemaPath, 'utf8'));
      }
    } finally {
      try {
        await ddlClient.query('SELECT pg_advisory_unlock($1)', [DDL_LOCK_KEY]);
      } finally {
        ddlClient.release();
      }
    }
    const db = { pool, ...wrap(pool.query.bind(pool)) };
    db.tx = async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await fn(wrap(client.query.bind(client)));
        await client.query('COMMIT');
        return r;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    };
    if (withSeed) {
      for (const [table, rows] of Object.entries(seedData)) {
        await seedIfEmpty(db, table, rows);
      }
      // Knowledge docs are code-owned content — upserted every boot
      // (content diff → version bump), not seeded-if-empty.
      await seedKnowledgeDocs(db);
    }
    state = db;
    return state;
  })();
  // A failed openDb must not poison the singleton: without the reset,
  // every later call re-throws the same rejected promise forever and
  // the partial pool stays leaked.
  opening.catch(() => {
    opening = undefined;
  });
  return opening;
}

let raizState;
let raizOpening;

// Read-only connection to mercadoraiz-db (SPEC-03). Runtime prefers
// DATABASE_URL_RAIZ; the default is the dev role created by initdb.
export function raizConnectionString() {
  return (
    process.env.DATABASE_URL_RAIZ ||
    'postgres://retail_intel_ro:dev-local-2026@localhost:5432/mercadoraiz-db'
  );
}

/**
 * Read-only pool to mercadoraiz-db — connects as `retail_intel_ro`
 * (SELECT-only grants). schema.sql is NOT applied and seeding never
 * runs: that database belongs to mercado-raiz.
 */
export async function openRaizDb({ connString } = {}) {
  if (raizState) return raizState;
  raizOpening ??= (async () => {
    const pool = new Pool({
      connectionString: connString ?? raizConnectionString(),
    });
    raizState = { pool, ...wrap(pool.query.bind(pool)) };
    return raizState;
  })();
  raizOpening.catch(() => {
    raizOpening = undefined;
  });
  return raizOpening;
}

export async function closeRaizDb() {
  const db = raizState ?? (await raizOpening);
  if (!db) return;
  raizState = undefined;
  raizOpening = undefined;
  await db.pool.end();
}

let authState;
let authOpening;

// SELECT-only pool to mercadoraiz-db as `retail_intel_auth`
// (SPEC-11): the role can read `usuarios` and nothing else — session
// state (refresh_tokens, auth_lockout) lives in our own database.
export function authConnectionString() {
  return (
    process.env.DATABASE_URL_AUTH ||
    'postgres://retail_intel_auth:dev-local-2026@localhost:5432/mercadoraiz-db'
  );
}

export async function openAuthDb({ connString } = {}) {
  if (authState) return authState;
  authOpening ??= (async () => {
    const pool = new Pool({
      connectionString: connString ?? authConnectionString(),
    });
    authState = { pool, ...wrap(pool.query.bind(pool)) };
    return authState;
  })();
  authOpening.catch(() => {
    authOpening = undefined;
  });
  return authOpening;
}

export async function closeAuthDb() {
  const db = authState ?? (await authOpening);
  if (!db) return;
  authState = undefined;
  authOpening = undefined;
  await db.pool.end();
}

let radarState;
let radarOpening;

// Optional RO pool to the retail-radar DWH (SPEC-03 task 22 —
// replaces the CSV/HTTP mock). Returns null when DATABASE_URL_RADAR
// is unset: callers fall back to raiz's `precios_competencia` table.
export function radarConnectionString() {
  return process.env.DATABASE_URL_RADAR || null;
}

export async function openRadarDb({ connString } = {}) {
  const cs = connString ?? radarConnectionString();
  if (!cs) return null;
  if (radarState) return radarState;
  radarOpening ??= (async () => {
    const pool = new Pool({ connectionString: cs });
    radarState = { pool, ...wrap(pool.query.bind(pool)) };
    return radarState;
  })();
  radarOpening.catch(() => {
    radarOpening = undefined;
  });
  return radarOpening;
}

export async function closeRadarDb() {
  const db = radarState ?? (await radarOpening);
  if (!db) return;
  radarState = undefined;
  radarOpening = undefined;
  await db.pool.end();
}

export async function seedIfEmpty(db, table, rows) {
  if (!rows?.length) return;
  const { c } = await db.get(`SELECT COUNT(*) AS c FROM ${table}`);
  if (c > 0) return;
  const cols = Object.keys(rows[0]);
  await db.tx(async (t) => {
    // The statement is prepared on the tx CLIENT — db.prepare would
    // run through the pool, outside the BEGIN/COMMIT.
    const stmt = t.prepare(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    );
    for (const row of rows) await stmt.run(...cols.map((col) => row[col]));
    // Seeds carry explicit ids — IDENTITY does not advance with
    // manual values; leave the sequence at MAX(id) or the next
    // insert without id collides with the seeded rows.
    if (cols.includes('id')) {
      await t.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), MAX(id)) FROM ${table}`,
      );
    }
  });
}

export async function closeDb(dropSchema = false) {
  const db = state ?? (await opening);
  if (!db) return;
  const options = db.pool.options?.options ?? '';
  state = undefined;
  opening = undefined;
  if (dropSchema) {
    const schema = options.match(/search_path=([a-z][a-z0-9_]*)/)?.[1];
    if (schema && IDENT_RE.test(schema)) {
      // Same DDL lock as openDb: the DROP CASCADE races with another
      // parallel test file's schema.sql.
      const DDL_LOCK_KEY = 0x52494c44; // 'RILD'
      const client = await db.pool.connect();
      try {
        await client.query('SELECT pg_advisory_lock($1)', [DDL_LOCK_KEY]);
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        try {
          await client.query('SELECT pg_advisory_unlock($1)', [DDL_LOCK_KEY]);
        } finally {
          client.release();
        }
      }
    }
  }
  await db.pool.end();
}
