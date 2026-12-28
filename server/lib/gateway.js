// External-gateway client (task 24): any query that may leave the
// perimeter goes through bridge-guard's semáforo pipeline — threat
// detection, obfuscation, classification and audit — never to a
// cloud LLM directly. bridge-guard authenticates against the same
// mercadoraiz-db `usuarios` table, so a service login works.
const cfg = () => ({
  url: process.env.BRIDGE_GUARD_URL?.replace(/\/+$/, '') ?? null,
  email: process.env.BRIDGE_GUARD_EMAIL ?? null,
  password: process.env.BRIDGE_GUARD_PASSWORD ?? null,
  timeoutMs: Number(process.env.BRIDGE_GUARD_TIMEOUT_MS ?? 30_000),
});

export const gatewayConfigured = () =>
  !!(cfg().url && cfg().email && cfg().password);

// 15-min access token cached minus margin; refreshed lazily + on 401.
let session = { token: null, validUntil: 0 };

async function post(fetchImpl, path, body, bearer) {
  const c = cfg();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), c.timeoutMs);
  try {
    return await fetchImpl(`${c.url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

async function login(fetchImpl) {
  const c = cfg();
  const res = await post(fetchImpl, '/api/auth/login', {
    email: c.email,
    password: c.password,
  });
  if (!res.ok) {
    throw new Error(`bridge-guard login failed (${res.status})`);
  }
  const { access_token } = await res.json();
  session = { token: access_token, validUntil: Date.now() + 13 * 60_000 };
}

// → bridge-guard /api/ai/analizar payload: {response, ruta,
// classification, motivoClasificacion, offlineMode, stats, ...}
export async function analizar(
  prompt,
  { lang = 'es', fetchImpl = fetch } = {},
) {
  if (!gatewayConfigured()) {
    const e = new Error('bridge-guard gateway not configured');
    e.status = 503;
    throw e;
  }
  if (!session.token || Date.now() >= session.validUntil) {
    await login(fetchImpl);
  }
  let res = await post(
    fetchImpl,
    '/api/ai/analizar',
    { prompt, lang },
    session.token,
  );
  if (res.status === 401) {
    await login(fetchImpl);
    res = await post(
      fetchImpl,
      '/api/ai/analizar',
      { prompt, lang },
      session.token,
    );
  }
  if (!res.ok) {
    const e = new Error(`bridge-guard /analizar failed (${res.status})`);
    e.status = 502;
    throw e;
  }
  return res.json();
}

// test seam — drop the cached session between cases
export function _resetSession() {
  session = { token: null, validUntil: 0 };
}
