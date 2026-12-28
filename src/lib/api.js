// Single backend client — every /api call goes through apiFetch so
// network failures, non-JSON bodies and server errors all surface as
// ApiError with a readable message for the UI.
export class ApiError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export async function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };

  let res;
  try {
    res = await fetch(`/api${path}`, { ...options, headers });
  } catch {
    throw new ApiError('Could not reach the server');
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON response — reported by status below.
  }
  if (!res.ok) {
    throw new ApiError(body?.error ?? `Server error ${res.status}`, res.status, body);
  }
  return body;
}

export const getInfo = () => apiFetch('/info');
