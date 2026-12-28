import 'dotenv/config';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, connectionString, openDb } from './db.js';

const { Client } = pg;
const here = dirname(fileURLToPath(import.meta.url));

// Business tables the RO user reads on mercadoraiz-db (SPEC-03).
export const RO_TABLES = [
  'productos',
  'ventas',
  'historial_stock',
  'alertas',
  'lotes',
  'proveedores',
  'producto_proveedor',
  'precios_competencia',
  'precios_historial',
];

// The auth role reads ONLY usuarios (login lookups, SPEC-11) — it
// never touches business tables, and refresh/lockout state lives in
// our own DB so mercadoraiz-db stays read-only for us.
export const AUTH_TABLES = ['usuarios'];

export const INTEL_DBS = ['retail_intel', 'retail_intel_test'];

// Tables/views the RO user reads on the retail-radar DWH (task 22) —
// gold views + the raw tables the views and history queries need.
// Provisioning runs only when DATABASE_URL_RADAR_ADMIN is set.
export const RADAR_RO_TABLES = [
  'v_product_prices',
  'v_price_daily',
  'v_ean_price_gap',
  'v_oos_now',
  'v_promo_now',
  'v_assortment',
  'v_promo_intensity',
  'price_snapshots',
  'products',
  'product_matches',
  'chain_products',
  'chains',
  'chain_locations',
  'promo_signals',
];

const IDENT_RE = /^[a-z][a-z0-9_]*$/;
// Strict quoting for role/table names (must be plain identifiers).
const qident = (s) => {
  if (!IDENT_RE.test(s)) throw new Error(`invalid identifier: ${s}`);
  return `"${s}"`;
};
// Database names allow hyphens (mercadoraiz-db) but stay restricted —
// they are still quoted via qname for defense in depth.
const DBNAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const qname = (s) => {
  if (!DBNAME_RE.test(s)) throw new Error(`invalid database name: ${s}`);
  return `"${String(s).replaceAll('"', '""')}"`;
};
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;

// Maintenance connection: same cluster as the intel DB, `postgres`
// maintenance database. Needs rights to CREATE DATABASE / CREATE ROLE
// / CREATE EXTENSION — the dev container's mercadoraiz user is
// superuser; in prod point INITDB_ADMIN_URL at an admin role.
export function adminUrl() {
  return (
    process.env.INITDB_ADMIN_URL ||
    'postgres://mercadoraiz:dev-local-2026@localhost:5432/postgres'
  );
}

// RO credentials come from DATABASE_URL_RAIZ so the env var stays the
// single source of truth for what initdb creates.
export function raizTarget() {
  const url = new URL(
    process.env.DATABASE_URL_RAIZ ||
      'postgres://retail_intel_ro:dev-local-2026@localhost:5432/mercadoraiz-db',
  );
  return {
    host: url.hostname,
    port: url.port || '5432',
    dbname: url.pathname.slice(1),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

// Radar RO credentials come from DATABASE_URL_RADAR — returns null
// when unset (the source is optional: precios_competencia fallback).
export function radarTarget() {
  if (!process.env.DATABASE_URL_RADAR) return null;
  const url = new URL(process.env.DATABASE_URL_RADAR);
  return {
    host: url.hostname,
    port: url.port || '5432',
    dbname: url.pathname.slice(1),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

// Auth credentials come from DATABASE_URL_AUTH — same shape as
// raizTarget: the env var is the single source of truth.
export function authTarget() {
  const url = new URL(
    process.env.DATABASE_URL_AUTH ||
      'postgres://retail_intel_auth:dev-local-2026@localhost:5432/mercadoraiz-db',
  );
  return {
    host: url.hostname,
    port: url.port || '5432',
    dbname: url.pathname.slice(1),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };
}

export async function ensureDatabase(client, name) {
  const { rows } = await client.query(
    'SELECT 1 FROM pg_database WHERE datname = $1',
    [name],
  );
  if (rows.length) return false;
  await client.query(`CREATE DATABASE ${qname(name)}`);
  return true;
}

// Idempotent: creates the role when missing, always re-asserts the
// password so DATABASE_URL_RAIZ rotations get applied on re-run.
export async function ensureRole(client, name, password) {
  const { rows } = await client.query(
    'SELECT 1 FROM pg_roles WHERE rolname = $1',
    [name],
  );
  if (!rows.length) {
    await client.query(`CREATE ROLE ${qident(name)} LOGIN PASSWORD ${lit(password)}`);
  } else {
    await client.query(`ALTER ROLE ${qident(name)} LOGIN PASSWORD ${lit(password)}`);
  }
}

export async function grantReadOnly(
  client,
  { dbname, role, ownerRole, tables = RO_TABLES },
) {
  await client.query(`GRANT CONNECT ON DATABASE ${qname(dbname)} TO ${qident(role)}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${qident(role)}`);
  for (const table of tables) {
    // Tables are only granted when present — mercadoraiz-db may not be
    // seeded yet on a fresh cluster.
    const { rows } = await client.query('SELECT to_regclass($1) AS t', [
      `public.${table}`,
    ]);
    if (!rows[0].t) {
      console.log(`  ~ skipping grant on missing table public.${table}`);
      continue;
    }
    await client.query(
      `GRANT SELECT ON TABLE public.${qident(table)} TO ${qident(role)}`,
    );
  }
  // Future tables created by the owner role stay readable.
  await client.query(
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${qident(ownerRole)} IN SCHEMA public ` +
      `GRANT SELECT ON TABLES TO ${qident(role)}`,
  );
}

// SELECT on AUTH_TABLES only — deliberately no default privileges:
// a future table must never leak into the auth role's reach.
export async function grantAuthRead(client, { role }) {
  for (const table of AUTH_TABLES) {
    const { rows } = await client.query('SELECT to_regclass($1) AS t', [
      `public.${table}`,
    ]);
    if (!rows[0].t) {
      console.log(`  ~ skipping grant on missing table public.${table}`);
      continue;
    }
    await client.query(
      `GRANT SELECT ON TABLE public.${qident(table)} TO ${qident(role)}`,
    );
  }
}

async function applySchemaTo(database) {
  const url = new URL(adminUrl());
  url.pathname = `/${database}`;
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(readFileSync(join(here, 'schema.sql'), 'utf8'));
  } finally {
    await client.end();
  }
}

export async function initdb() {
  const admin = new URL(adminUrl());
  const adminClient = new Client({ connectionString: admin.toString() });
  await adminClient.connect();
  try {
    for (const name of INTEL_DBS) {
      const created = await ensureDatabase(adminClient, name);
      console.log(`${created ? '+ created' : '= exists'} database ${name}`);
    }

    const raiz = raizTarget();
    await ensureRole(adminClient, raiz.user, raiz.password);
    console.log(`= role ${raiz.user}`);
    const auth = authTarget();
    await ensureRole(adminClient, auth.user, auth.password);
    console.log(`= role ${auth.user}`);

    if (raiz.dbname) {
      const grantsUrl = new URL(admin.toString());
      grantsUrl.hostname = raiz.host;
      grantsUrl.port = raiz.port;
      grantsUrl.pathname = `/${raiz.dbname}`;
      const grantsClient = new Client({ connectionString: grantsUrl.toString() });
      await grantsClient.connect();
      try {
        await grantReadOnly(grantsClient, {
          dbname: raiz.dbname,
          role: raiz.user,
          ownerRole: admin.username,
        });
        console.log(`= SELECT granted on ${raiz.dbname} → ${raiz.user}`);
      } finally {
        await grantsClient.end();
      }
    }

    if (auth.dbname) {
      const authUrl = new URL(admin.toString());
      authUrl.hostname = auth.host;
      authUrl.port = auth.port;
      authUrl.pathname = `/${auth.dbname}`;
      const authClient = new Client({ connectionString: authUrl.toString() });
      await authClient.connect();
      try {
        await authClient.query(
          `GRANT CONNECT ON DATABASE ${qname(auth.dbname)} TO ${qident(auth.user)}`,
        );
        await authClient.query(
          `GRANT USAGE ON SCHEMA public TO ${qident(auth.user)}`,
        );
        await grantAuthRead(authClient, { role: auth.user });
        console.log(`= usuarios SELECT granted → ${auth.user}`);
      } finally {
        await authClient.end();
      }
    }
  } finally {
    await adminClient.end();
  }

  // retail-radar DWH (task 22): provision the RO role there when
  // DATABASE_URL_RADAR_ADMIN points at an admin role on that cluster
  // — a different host from the local admin connection above.
  const radar = radarTarget();
  if (radar && process.env.DATABASE_URL_RADAR_ADMIN) {
    const radarAdmin = new Client({
      connectionString: process.env.DATABASE_URL_RADAR_ADMIN,
    });
    await radarAdmin.connect();
    try {
      await ensureRole(radarAdmin, radar.user, radar.password);
      console.log(`= role ${radar.user} (retail-radar)`);
      const grantsClient = new Client({
        connectionString: (() => {
          const u = new URL(process.env.DATABASE_URL_RADAR_ADMIN);
          u.pathname = `/${radar.dbname}`;
          return u.toString();
        })(),
      });
      await grantsClient.connect();
      try {
        await grantReadOnly(grantsClient, {
          dbname: radar.dbname,
          role: radar.user,
          ownerRole: new URL(process.env.DATABASE_URL_RADAR_ADMIN).username,
          tables: RADAR_RO_TABLES,
        });
        console.log(`= SELECT granted on ${radar.dbname} → ${radar.user}`);
      } finally {
        await grantsClient.end();
      }
    } finally {
      await radarAdmin.end();
    }
  } else if (radar) {
    console.log(
      `~ DATABASE_URL_RADAR set but no DATABASE_URL_RADAR_ADMIN — ` +
        `skipping RO role provisioning on ${radar.dbname}`,
    );
  }

  await applySchemaTo('retail_intel_test');
  console.log('= schema applied → retail_intel_test');

  // openDb applies schema.sql + seed on the live DATABASE_URL_INTEL.
  await openDb();
  console.log(`= schema + seed applied → ${connectionString()}`);
  await closeDb();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initdb();
  console.log('initdb ok');
}
