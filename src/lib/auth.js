// Client-side auth (SPEC-11): access JWT lives in memory only; the
// httpOnly ri_refresh cookie + readable ri_csrf cookie drive silent
// refresh. On dead sessions the app fires 'ri:unauthorized'.

let accessToken = null;

const csrfCookie = () =>
  document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('ri_csrf='))
    ?.split('=')[1] ?? '';

export const getToken = () => accessToken;

export function setToken(token) {
  accessToken = token;
}

// Concurrent 401s share the same refresh cookie — a second POST with
// the old token triggers the backend's family reuse-detection and
// revokes the whole session. Dedupe: all callers await one refresh.
let refreshEnCurso = null;
export function tryRefresh() {
  refreshEnCurso ??= (async () => {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfCookie() },
      credentials: 'same-origin',
    }).catch(() => null);
    if (!res?.ok) return null;
    const data = await res.json();
    accessToken = data.access_token;
    return data.usuario;
  })().finally(() => {
    refreshEnCurso = null;
  });
  return refreshEnCurso;
}

export async function login(email, password) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? 'login failed');
  accessToken = body.access_token;
  return body.usuario;
}

export async function logout() {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfCookie() },
    credentials: 'same-origin',
  }).catch(() => {});
  accessToken = null;
}
