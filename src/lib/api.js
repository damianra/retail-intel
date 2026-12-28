// Single backend client — every /api call goes through apiFetch so
// network failures, non-JSON bodies and server errors all surface as
// ApiError with a readable message for the UI. Authenticated calls
// attach the in-memory Bearer token; a 401 triggers one silent
// refresh retry before surfacing 'ri:unauthorized' (App redirects to
// /login).
import { getToken, tryRefresh } from './auth.js';

export class ApiError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export async function apiFetch(path, options = {}, retry = true) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  let res;
  try {
    res = await fetch(`/api${path}`, {
      ...options,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('Could not reach the server');
  }

  if (res.status === 401 && retry) {
    const usuario = await tryRefresh();
    if (usuario) return apiFetch(path, options, false);
    window.dispatchEvent(new Event('ri:unauthorized'));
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

const qs = (params) => {
  const s = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v != null),
  ).toString();
  return s ? `?${s}` : '';
};

export const getInfo = () => apiFetch('/info');
export const getResumenQuiebres = (dias) =>
  apiFetch(`/intel/quiebres/resumen${qs({ dias })}`);
export const getHeatmapQuiebres = () => apiFetch('/intel/quiebres/heatmap');
export const getTopQuiebres = ({ dias, limit } = {}) =>
  apiFetch(`/intel/quiebres/top${qs({ dias, limit })}`);
export const getProveedoresQuiebres = (dias) =>
  apiFetch(`/intel/quiebres/proveedores${qs({ dias })}`);
export const getCorrelacionPrecio = (dias) =>
  apiFetch(`/intel/quiebres/correlacion-precio${qs({ dias })}`);
export const getResumenPrecios = (dias) =>
  apiFetch(`/intel/precios/resumen${qs({ dias })}`);
export const getTablaPrecios = ({ dias, zona, limit, offset } = {}) =>
  apiFetch(`/intel/precios/tabla${qs({ dias, zona, limit, offset })}`);
export const getCadenasPrecios = (dias) =>
  apiFetch(`/intel/precios/cadenas${qs({ dias })}`);
export const getTendenciasPrecios = (dias) =>
  apiFetch(`/intel/trends/precios${qs({ dias })}`);
export const getAlertas = ({ tipo, severidad, limit } = {}) =>
  apiFetch(`/intel/alertas${qs({ tipo, severidad, limit })}`);
export const getEjecutivo = () => apiFetch('/intel/ejecutivo');
export const postConsulta = (prompt) =>
  apiFetch('/intel/consulta', {
    method: 'POST',
    body: JSON.stringify({ prompt }),
  });
export const getCorridas = (limit) => apiFetch(`/corridas${qs({ limit })}`);
export const getRecomendaciones = ({ tipo, severidad, limit } = {}) =>
  apiFetch(`/recomendaciones${qs({ tipo, severidad, limit })}`);
export const postFeedback = (id, { util, comentario } = {}) =>
  apiFetch(`/recomendaciones/${id}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ util, comentario }),
  });
export const getReglas = (estado) => apiFetch(`/reglas${qs({ estado })}`);
export const postRegla = ({ slug, descripcion, formula, evidencia } = {}) =>
  apiFetch('/reglas', {
    method: 'POST',
    body: JSON.stringify({ slug, descripcion, formula, evidencia }),
  });
export const postReglaTransicion = (id, transicion) =>
  apiFetch(`/reglas/${id}/${transicion}`, { method: 'POST' });
