// Shared demand statistics (SPEC-05): EWMA half-life 30d over
// eligible days + mean/stddev/OLS trend — the same math
// mercado-raiz's estadisticasDemanda uses, so every consumer
// (detectar-patrones, detectar-precios) reports identical figures.
//
// `serie` = units per window day (oldest→newest); `excluir` = set of
// indexes not eligible (e.g. quiebre days are no-shelf, not zero
// demand).
export const HALF_LIFE_DIAS = 30;

export function estadisticasDemanda(serie, excluir = new Set()) {
  let wSum = 0,
    dSum = 0;
  const elegibles = [];
  for (let i = 0; i < serie.length; i++) {
    if (excluir.has(i)) continue;
    const w = 0.5 ** ((serie.length - 1 - i) / HALF_LIFE_DIAS);
    wSum += w;
    dSum += w * serie[i];
    elegibles.push(serie[i]);
  }
  const demanda = wSum > 0 ? dSum / wSum : 0;
  const n = elegibles.length;
  const media = n > 0 ? elegibles.reduce((a, b) => a + b, 0) / n : 0;
  const desvio =
    n > 0
      ? Math.sqrt(elegibles.reduce((s, v) => s + (v - media) ** 2, 0) / n)
      : 0;
  let tendencia = 0;
  if (n > 1) {
    const xs = [],
      ys = [];
    for (let i = 0; i < serie.length; i++) {
      if (!excluir.has(i)) {
        xs.push(i);
        ys.push(serie[i]);
      }
    }
    const xm = xs.reduce((a, b) => a + b, 0) / n;
    const num = xs.reduce((s, x, i) => s + (x - xm) * (ys[i] - media), 0);
    const den = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
    tendencia = den > 0 ? num / den : 0;
  }
  return {
    demanda,
    media,
    desvio,
    cv: media > 0 ? desvio / media : null,
    tendencia,
    n,
  };
}

// Price zone vs the market range (same semantics as mercado-raiz's
// posicionPrecio/indicePrecio — one truth for competitiveness).
export function posicionPrecio(precio, min, max) {
  if (precio == null || min == null || max == null) return 'SIN_DATOS';
  if (precio <= min) return 'BAJO_MIN';
  if (precio > max) return 'SOBRE_MAX';
  return 'EN_RANGO';
}

export const indicePrecio = (precio, min) =>
  precio == null || min == null || min === 0
    ? null
    : Math.round((precio / min) * 1000) / 10;
