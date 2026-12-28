// Pure helpers to replay the daily stock position from the
// historial_stock movement chain — a port of mercado-raiz's
// server/models/stock-serie.js, same semantics (one truth):
//
//   · each day's position = `cantidad_nueva` of the last movement
//     ≤ that day; days before the first movement inherit its
//     `cantidad_anterior` (documented approximation);
//   · no movements → null (unreliable source — callers report
//     missing data, never invent it).
//
// Movements arrive ordered by (fecha, id) with the ISO day in `m.f`;
// window dates are ISO dates — lexicographic compare is
// chronological.

// ISO dates of the window [hoy − dias + 1 … hoy], oldest first.
// `hoy` comes from the source DB (CURRENT_DATE::text) so process TZ
// never shifts the window.
export function fechasVentana(hoy, dias) {
  const hoyMs = Date.parse(`${hoy}T00:00:00Z`);
  const fechas = [];
  for (let i = dias - 1; i >= 0; i--) {
    fechas.push(new Date(hoyMs - i * 86400000).toISOString().slice(0, 10));
  }
  return fechas;
}

// Replays the movement chain over the window → [position per day].
// null when the product has no movements.
export function seriePosicionStock(movs, fechas) {
  if (movs.length === 0) return null;

  let cursor = 0;
  let posicion = movs[0].cantidad_anterior;
  const serie = new Array(fechas.length);

  for (let i = 0; i < fechas.length; i++) {
    while (cursor < movs.length && movs[cursor].f <= fechas[i]) {
      posicion = movs[cursor].cantidad_nueva;
      cursor++;
    }
    serie[i] = posicion;
  }
  return serie;
}

// Contiguous stockout episodes (position ≤ 0 runs) over the window.
// Returns [] when the series exists but never hits zero; null when
// the series itself is unavailable.
export function episodiosQuiebre(posiciones) {
  if (posiciones == null) return null;
  const episodios = [];
  let inicio = -1;
  for (let i = 0; i <= posiciones.length; i++) {
    const enQuiebre = i < posiciones.length && posiciones[i] <= 0;
    if (enQuiebre && inicio < 0) inicio = i;
    if (!enQuiebre && inicio >= 0) {
      episodios.push({ desde_i: inicio, hasta_i: i - 1, dias: i - inicio });
      inicio = -1;
    }
  }
  return episodios;
}
