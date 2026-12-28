// Auth (SPEC-11) — port of the bridge-guard pattern, adapted to our
// hard read-only constraint on mercadoraiz-db:
//   · `usuarios` is read through the `retail_intel_auth` role pool
//     (SELECT on usuarios only) — same users/roles as the ecosystem;
//   · `refresh_tokens` (rotating opaque tokens, family reuse
//     detection) and `auth_lockout` (per-email lockout) live in OUR
//     database — mercadoraiz-db stays strictly read-only.
// scrypt passwords ($scrypt$ format shared with mercado-raiz hashes,
// $argon2id$ legacy supported), JWT HS256 15m via jose with
// token_version invalidation, timing-oracle dummy verify on login.

import crypto, {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { openAuthDb, openDb } from '../db.js';

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;

export function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, KEY_LEN, SCRYPT);
  const params = `N=${SCRYPT.N},r=${SCRYPT.r},p=${SCRYPT.p}`;
  return `$scrypt$${params}$${salt.toString('base64')}$${key.toString('base64')}`;
}

// Constant-time verify — $scrypt$ (native) and $argon2id$ (legacy,
// the usuarios table is shared with mercado-raiz). Malformed hash →
// false, never throws.
const argon2Sync = crypto.argon2Sync;
export function verifyPassword(password, stored) {
  const partes = String(stored ?? '').split('$');
  // ['', 'scrypt', 'N=…,r=…,p=…', saltB64, keyB64]
  if (partes.length !== 5) return false;
  const params = Object.fromEntries(
    partes[2].split(',').map((kv) => kv.split('=')),
  );
  const salt = Buffer.from(partes[3], 'base64');
  const esperado = Buffer.from(partes[4], 'base64');
  let key;
  try {
    if (partes[1] === 'scrypt') {
      key = scryptSync(password, salt, esperado.length, {
        N: Number(params.N),
        r: Number(params.r),
        p: Number(params.p),
      });
    } else if (partes[1] === 'argon2id' && argon2Sync) {
      key = argon2Sync('argon2id', {
        message: password,
        nonce: salt,
        parallelism: Number(params.p),
        tagLength: esperado.length,
        memory: Number(params.m),
        passes: Number(params.t),
      });
    } else {
      return false;
    }
  } catch {
    return false;
  }
  return key.length === esperado.length && timingSafeEqual(key, esperado);
}

// --- JWT (access token, 15 min) ---

let warnedNoSecret = false;
const secret = () => {
  const s = process.env.JWT_SECRET || 'dev-only-jwt-secret-do-not-use-in-prod';
  if (
    process.env.NODE_ENV === 'production' &&
    !process.env.JWT_SECRET &&
    !warnedNoSecret
  ) {
    warnedNoSecret = true;
    console.warn('[auth] JWT_SECRET not set — using insecure dev secret');
  }
  return new TextEncoder().encode(s);
};

export async function firmarAccessToken(usuario) {
  return new SignJWT({ rol: usuario.rol, token_version: usuario.token_version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(usuario.id))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(secret());
}

export async function verificarAccessToken(token) {
  const { payload } = await jwtVerify(token, secret());
  return payload; // { sub, rol, token_version, iat, exp }
}

// --- Opaque rotating refresh tokens (own DB) ---

const REFRESH_TTL_DIAS = 7;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const nuevoSecreto = () => randomBytes(32).toString('base64url');
const hashEq = (a, b) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function insertarRefresh(usuarioId, familia, csrf, req) {
  const db = await openDb();
  const secreto = nuevoSecreto();
  await db.run(
    `INSERT INTO refresh_tokens
     (usuario_id, token_hash, familia, csrf_hash, expira_en, user_agent, ip)
     VALUES (?, ?, ?, ?, now() + interval '${REFRESH_TTL_DIAS} days', ?, ?)`,
    [
      usuarioId,
      sha256(secreto),
      familia,
      sha256(csrf),
      req?.headers?.['user-agent'] ?? null,
      req?.ip ?? null,
    ],
  );
  // The token travels as familia.secreto — a plaintext family lets
  // reuse detection work without scanning the table.
  return `${familia}.${secreto}`;
}

export async function emitirRefresh(usuarioId, req) {
  const familia = randomBytes(16).toString('base64url');
  const csrf = nuevoSecreto();
  return { refresh: await insertarRefresh(usuarioId, familia, csrf, req), csrf };
}

// Rotates the cookie's refresh token → {usuario, refresh, csrf} or
// throws {status:401|403}. Reuse detection: a token of a known
// family that is no longer current → someone replayed an old token —
// the whole family gets revoked.
export async function rotarRefresh(cookieToken, csrfHeader, req) {
  const db = await openDb();
  const authDb = await openAuthDb();
  const [familia] = String(cookieToken ?? '').split('.');
  if (!familia) throw { status: 401, error: 'session expired' };

  const row = await db.get(
    `SELECT * FROM refresh_tokens
     WHERE token_hash = ? AND revocado = 0 AND expira_en > now()`,
    [sha256(String(cookieToken).split('.')[1] ?? '')],
  );

  if (!row) {
    const { c } = await db.get(
      'SELECT COUNT(*)::int AS c FROM refresh_tokens WHERE familia = ?',
      [familia],
    );
    if (c > 0) {
      await db.run('UPDATE refresh_tokens SET revocado = 1 WHERE familia = ?', [
        familia,
      ]);
    }
    throw { status: 401, error: 'session expired' };
  }

  if (!csrfHeader || !hashEq(sha256(csrfHeader), row.csrf_hash)) {
    throw { status: 403, error: 'invalid csrf token' };
  }

  const usuario = await authDb.get(
    'SELECT * FROM usuarios WHERE id = ? AND activo = 1',
    [row.usuario_id],
  );
  if (!usuario) throw { status: 401, error: 'session expired' };

  await db.run('UPDATE refresh_tokens SET revocado = 1 WHERE id = ?', [row.id]);
  const csrf = nuevoSecreto();
  const refresh = await insertarRefresh(usuario.id, row.familia, csrf, req);
  return { usuario, refresh, csrf };
}

export async function revocarRefresh(cookieToken) {
  if (!cookieToken) return;
  const db = await openDb();
  await db.run('UPDATE refresh_tokens SET revocado = 1 WHERE token_hash = ?', [
    sha256(String(cookieToken).split('.')[1] ?? ''),
  ]);
}

export async function getRefreshVigente(cookieToken) {
  if (!cookieToken) return null;
  const db = await openDb();
  return (
    (await db.get(
      `SELECT * FROM refresh_tokens
       WHERE token_hash = ? AND revocado = 0 AND expira_en > now()`,
      [sha256(String(cookieToken).split('.')[1] ?? '')],
    )) ?? null
  );
}

// --- Login with lockout (own auth_lockout table, keyed by email) ---

const MAX_INTENTOS = 5;
const BLOQUEO_MIN = 15;
// Precomputed hash of a random string — verified when the email is
// unknown or the user inactive so the 401 latency can't leak whether
// the account exists.
const DUMMY_HASH =
  '$scrypt$N=16384,r=8,p=1$hxmrVMe2rTyjhj4OWFzMnA==$' +
  '+3p62UBKA+A6n4MUoIhpi72wziJkNrNPUqH96D9VrlIcmjYq4QZoVhV5EgtMKIELXyNGskHSACCVYuJNROWF6g==';

export async function getUsuarioPorEmail(email) {
  const authDb = await openAuthDb();
  return (await authDb.get('SELECT * FROM usuarios WHERE email = ?', [email])) ?? null;
}

// Authenticated usuario or null — a generic 401 outside, no
// "email exists but password doesn't" oracle.
export async function autenticar(email, password) {
  const usuario = await getUsuarioPorEmail(email);
  const db = await openDb();
  const ahora = Date.now();

  let lock = await db.get('SELECT * FROM auth_lockout WHERE email = ?', [email]);
  if (lock?.bloqueado_hasta && new Date(lock.bloqueado_hasta).getTime() <= ahora) {
    await db.run(
      'UPDATE auth_lockout SET intentos = 0, bloqueado_hasta = NULL WHERE email = ?',
      [email],
    );
    lock = { ...lock, intentos: 0, bloqueado_hasta: null };
  }
  const bloqueado =
    lock?.bloqueado_hasta && new Date(lock.bloqueado_hasta).getTime() > ahora;
  if (!usuario || !usuario.activo || bloqueado) {
    verifyPassword(password, DUMMY_HASH);
    return null;
  }

  if (!verifyPassword(password, usuario.password_hash)) {
    const intentos = (lock?.intentos ?? 0) + 1;
    const bloqueo =
      intentos >= MAX_INTENTOS ? new Date(ahora + BLOQUEO_MIN * 60_000) : null;
    await db.run(
      `INSERT INTO auth_lockout (email, intentos, bloqueado_hasta)
       VALUES (?, ?, ?)
       ON CONFLICT (email) DO UPDATE
         SET intentos = EXCLUDED.intentos,
             bloqueado_hasta = coalesce(EXCLUDED.bloqueado_hasta,
                                        auth_lockout.bloqueado_hasta)`,
      [email, intentos, bloqueo],
    );
    return null;
  }

  await db.run(
    `INSERT INTO auth_lockout (email, intentos, bloqueado_hasta) VALUES (?, 0, NULL)
     ON CONFLICT (email) DO UPDATE SET intentos = 0, bloqueado_hasta = NULL`,
    [email],
  );
  return usuario;
}

// Current user for requireAuth: exists, active, token_version up to
// date (a role/password change in mercado-raiz bumps it, invalidating
// JWTs issued before).
export async function usuarioParaToken(payload) {
  if (!payload?.sub) return null;
  const authDb = await openAuthDb();
  const u = await authDb.get(
    `SELECT id, email, nombre, rol, avatar_url, token_version
     FROM usuarios WHERE id = ? AND activo = 1`,
    [Number(payload.sub)],
  );
  if (!u || u.token_version !== payload.token_version) return null;
  return u;
}

export const publico = (u) => ({
  id: u.id,
  email: u.email,
  nombre: u.nombre,
  rol: u.rol,
  avatar_url: u.avatar_url,
});
