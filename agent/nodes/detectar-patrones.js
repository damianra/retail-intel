// Graph node `detectar-patrones` (SPEC-05) — pure function over the
// `leer-quiebres` payload. Per product it computes the numeric
// evidence (OOS rate, episode recurrence/duration, demand CV, price↔
// availability correlation, real-vs-agreed lead time) and applies
// the framework-quiebres traffic-light — every number downstream
// sees comes from here, never from the LLM.
//
// Demand math mirrors mercado-raiz's estadisticasDemanda (EWMA
// half-life 30d over eligible days, quiebre days excluded from every
// denominator) so both systems report identical figures.
import {
  episodiosQuiebre,
  fechasVentana,
  seriePosicionStock,
} from '../lib/stock-serie.js';

const HALF_LIFE_DIAS = 30;
const DIAS_BUFFER = 7;
const TASA_OOS_ROJA = 0.15;
const SISTEMICO_MIN_PRODUCTOS = 3;
const PISO_TOP_DEMANDA = 0.8; // p80 quintile of moving products
const INDICE_OPORTUNIDAD = 85; // BAJO_MIN with index < 85 = margin leak

export const SEV_RANK = { verde: 0, amarillo: 1, rojo: 2, critico: 3 };
const SEVS = ['verde', 'amarillo', 'rojo', 'critico'];

const r2 = (n) => (n == null || !Number.isFinite(n) ? null : Number(n.toFixed(2)));
const r4 = (n) => (n == null || !Number.isFinite(n) ? null : Number(n.toFixed(4)));

// Price zone vs the market range (same semantics as mercado-raiz's
// posicionPrecio/indicePrecio — one truth for competitiveness).
function posicionPrecio(precio, min, max) {
  if (precio == null || min == null || max == null) return 'SIN_DATOS';
  if (precio <= min) return 'BAJO_MIN';
  if (precio > max) return 'SOBRE_MAX';
  return 'EN_RANGO';
}

const indicePrecio = (precio, min) =>
  precio == null || min == null || min === 0
    ? null
    : Math.round((precio / min) * 1000) / 10;

// Daily own-price series over the window: `preciosHistorial` rows
// hold precio_anterior→precio_nuevo per change date; the current
// precio_venta anchors the tail.
function seriePrecio(preciosHistorial, precioActual, fechas) {
  const cambios = [...preciosHistorial].sort((a, b) =>
    b.fecha < a.fecha ? -1 : b.fecha > a.fecha ? 1 : 0,
  );
  return fechas.map((f) => {
    let precio = precioActual;
    for (const c of cambios) {
      if (c.fecha > f) precio = c.precio_anterior;
      else break;
    }
    return precio;
  });
}

function pearson(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  return dx === 0 || dy === 0 ? null : num / Math.sqrt(dx * dy);
}

// FNV-1a → stable positive int for categoria entities (the table has
// no categoria id — the name also travels in evidencia).
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function analizar(p, fechas, dias) {
  const ventasPorDia = new Map(p.ventasDiarias.map((v) => [v.fecha, v.unidades]));
  const serie = fechas.map((f) => ventasPorDia.get(f) ?? 0);
  const posiciones = seriePosicionStock(p.movs, fechas);
  const episodios = episodiosQuiebre(posiciones);
  const quiebreIdx = new Set();
  // null (never invented) when the movement chain is unavailable —
  // same semantics as mercado-raiz's dias_en_quiebre.
  let diasQ = posiciones ? 0 : null;
  if (posiciones) {
    for (let i = 0; i < posiciones.length; i++) {
      if (posiciones[i] <= 0) {
        diasQ++;
        quiebreIdx.add(i);
      }
    }
  }

  // EWMA demand over eligible days (quiebre days excluded — they are
  // not zero demand, they are no shelf).
  let wSum = 0, dSum = 0;
  const elegibles = [];
  for (let i = 0; i < serie.length; i++) {
    if (quiebreIdx.has(i)) continue;
    const w = 0.5 ** ((serie.length - 1 - i) / HALF_LIFE_DIAS);
    wSum += w;
    dSum += w * serie[i];
    elegibles.push(serie[i]);
  }
  const demanda = wSum > 0 ? dSum / wSum : 0;
  const n = elegibles.length;
  const media = n > 0 ? elegibles.reduce((a, b) => a + b, 0) / n : 0;
  const desvio =
    n > 0 ? Math.sqrt(elegibles.reduce((s, v) => s + (v - media) ** 2, 0) / n) : 0;
  let tendencia = 0;
  if (n > 1) {
    const xs = [], ys = [];
    for (let i = 0; i < serie.length; i++) {
      if (!quiebreIdx.has(i)) {
        xs.push(i);
        ys.push(serie[i]);
      }
    }
    const xm = xs.reduce((a, b) => a + b, 0) / n;
    const num = xs.reduce((s, x, i) => s + (x - xm) * (ys[i] - media), 0);
    const den = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
    tendencia = den > 0 ? num / den : 0;
  }

  // Real vs agreed lead: without purchase orders, the replenishment
  // lag proxy is the mean quiebre-episode duration (stock-0 →
  // restocked). null when no episodes — honest, not invented.
  const episodiosN = episodios?.length ?? null;
  const durMedia =
    episodiosN > 0
      ? episodios.reduce((a, e) => a + e.dias, 0) / episodiosN
      : null;

  const cobertura = demanda > 0 ? p.stock_actual / demanda : null;
  const zona = posicionPrecio(p.precio_venta, p.mercado.min, p.mercado.max);
  const indice = indicePrecio(p.precio_venta, p.mercado.min);
  const disponible = posiciones?.map((x) => (x > 0 ? 1 : 0)) ?? null;
  const corrPrecioDisp =
    disponible && p.preciosHistorial.length
      ? pearson(disponible, seriePrecio(p.preciosHistorial, p.precio_venta, fechas))
      : null;
  const margenPerdido =
    p.costo != null && p.precio_venta != null && diasQ != null && diasQ > 0
      ? r2((p.precio_venta - p.costo) * demanda * diasQ)
      : null;

  // "Same week" signature for the systemic pass: episode overlapping
  // the window's last 7 days, or currently out of stock.
  const quiebreReciente =
    p.stock_actual <= 0 ||
    (episodios?.some((e) => e.hasta_i >= fechas.length - 7) ?? false);

  return {
    p,
    diasQ,
    quiebreReciente,
    episodiosN,
    durMedia,
    demanda,
    desvio,
    cv: media > 0 ? desvio / media : null,
    tendencia,
    cobertura,
    tasaOos: posiciones ? diasQ / fechas.length : null,
    recurrencia30d: episodiosN != null ? episodiosN * (30 / dias) : null,
    enQuiebre: p.stock_actual <= 0,
    zona,
    indice,
    corrPrecioDisp,
    margenPerdido,
  };
}

function evidenciaBase(a) {
  const ev = [
    { metrica: 'demanda_diaria', valor: r4(a.demanda) },
    { metrica: 'cobertura_dias', valor: r2(a.cobertura) },
    { metrica: 'dias_en_quiebre', valor: a.diasQ },
    { metrica: 'tasa_oos', valor: r4(a.tasaOos) },
    { metrica: 'episodios_quiebre', valor: a.episodiosN },
    { metrica: 'recurrencia_quiebre_30d', valor: r4(a.recurrencia30d) },
    { metrica: 'duracion_media_quiebre_d', valor: r2(a.durMedia) },
    { metrica: 'cv_demanda', valor: r4(a.cv) },
    { metrica: 'tendencia_diaria', valor: r4(a.tendencia) },
    { metrica: 'lead_esperado_d', valor: a.p.lead_dias },
    // real-vs-agreed: episode duration is the replenishment proxy —
    // delta days beyond the agreed lead, null when no episodes.
    {
      metrica: 'lead_desvio_d',
      valor:
        a.durMedia != null && a.p.lead_dias != null
          ? r2(a.durMedia - a.p.lead_dias)
          : null,
    },
    { metrica: 'zona_precio', valor: a.zona },
    { metrica: 'indice_precio', valor: a.indice },
    { metrica: 'corr_precio_disponibilidad', valor: r4(a.corrPrecioDisp) },
    { metrica: 'margen_perdido', valor: a.margenPerdido },
  ];
  return ev.filter((e) => e.valor != null);
}

// Framework traffic-light + tipo for ONE product's stock signals.
// Returns null when there is nothing to escalate.
function clasificarQuiebre(a) {
  const { p, episodiosN, cobertura, demanda } = a;
  const lead = p.lead_dias;
  const demandaPositiva = demanda > 0;
  if (a.enQuiebre && demandaPositiva) {
    return {
      tipo: (episodiosN ?? 0) >= 2 ? 'quiebre_recurrente' : 'riesgo_quiebre',
      severidad: 'critico',
    };
  }
  if ((episodiosN ?? 0) >= 2 && demandaPositiva) {
    return {
      tipo: 'quiebre_recurrente',
      severidad: (a.tasaOos ?? 0) >= TASA_OOS_ROJA ? 'rojo' : 'amarillo',
    };
  }
  if (demandaPositiva && p.stock_actual < p.stock_minimo) {
    return { tipo: 'riesgo_quiebre', severidad: 'rojo' };
  }
  if ((episodiosN ?? 0) === 1 && demandaPositiva) {
    return { tipo: 'riesgo_quiebre', severidad: 'amarillo' };
  }
  if (cobertura != null && lead > 0) {
    if (cobertura < lead / 2) return { tipo: 'riesgo_quiebre', severidad: 'rojo' };
    if (cobertura < lead) return { tipo: 'riesgo_quiebre', severidad: 'amarillo' };
    if (cobertura < lead + DIAS_BUFFER && a.tendencia > 0) {
      // watch level: rising demand on a thin-but-covered buffer
      return { tipo: 'riesgo_quiebre', severidad: 'verde' };
    }
  }
  return null;
}

function clasificarPrecio(a, pisoTop) {
  if (a.zona === 'SOBRE_MAX' && a.demanda >= pisoTop && a.demanda > 0) {
    return { tipo: 'precio_riesgo', severidad: 'amarillo' };
  }
  if (a.zona === 'BAJO_MIN' && a.indice != null && a.indice < INDICE_OPORTUNIDAD) {
    return { tipo: 'precio_riesgo', severidad: 'amarillo' };
  }
  return null;
}

export function detectarPatrones({ hoy, dias, productos }) {
  const fechas = fechasVentana(hoy, dias);
  const analisis = productos.map((p) => ({
    ...analizar(p, fechas, dias),
    posicionesConfiables: seriePosicionStock(p.movs, fechas) != null,
  }));

  // Top-seller floor: p80 of demanda over products that move.
  const demandas = analisis
    .map((a) => a.demanda)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const pisoTop = demandas.length
    ? demandas[Math.floor(demandas.length * PISO_TOP_DEMANDA)]
    : Infinity;

  const candidatos = [];
  const conQuiebre = [];
  for (const a of analisis) {
    const q = clasificarQuiebre(a);
    if (q) {
      a.severidadClase = q.severidad;
      candidatos.push({
        tipo: q.tipo,
        entidad_tipo: 'producto',
        entidad_id: a.p.id,
        entidad_nombre: `${a.p.nombre} (${a.p.sku})`,
        severidad: q.severidad,
        evidencia: evidenciaBase(a),
      });
      if (a.quiebreReciente) conQuiebre.push(a);
    }
    const pr = clasificarPrecio(a, pisoTop);
    if (pr) {
      candidatos.push({
        tipo: pr.tipo,
        entidad_tipo: 'producto',
        entidad_id: a.p.id,
        entidad_nombre: `${a.p.nombre} (${a.p.sku})`,
        severidad: pr.severidad,
        evidencia: [
          { metrica: 'zona_precio', valor: a.zona },
          { metrica: 'indice_precio', valor: a.indice },
          { metrica: 'precio_venta', valor: a.p.precio_venta },
          { metrica: 'min_mercado', valor: a.p.mercado.min },
          { metrica: 'max_mercado', valor: a.p.mercado.max },
          { metrica: 'demanda_diaria', valor: r4(a.demanda) },
        ].filter((e) => e.valor != null),
      });
    }
  }

  // Systemic pass (playbooks-quiebres): ≥3 products of the same
  // supplier or category with stockout signals → entity-level
  // candidate, not per-SKU noise.
  const sistemico = (grupoPor, entidad_tipo, nombreDe) => {
    const grupos = new Map();
    for (const a of conQuiebre) {
      const k = grupoPor(a.p);
      if (k == null) continue;
      const g = grupos.get(k) ?? [];
      g.push(a);
      grupos.set(k, g);
    }
    for (const [k, miembros] of grupos) {
      if (miembros.length < SISTEMICO_MIN_PRODUCTOS) continue;
      // The group's severity is at least `rojo` when any member is
      // currently out of stock — a live multi-SKU outage is systemic.
      const maxSev =
        SEVS[Math.max(...miembros.map((m) => SEV_RANK[m.severidadClase]))];
      const severidad =
        miembros.some((m) => m.enQuiebre) && SEV_RANK[maxSev] < SEV_RANK.rojo
          ? 'rojo'
          : maxSev;
      const margen = miembros.reduce((s, m) => s + (m.margenPerdido ?? 0), 0);
      candidatos.push({
        tipo: 'quiebre_sistemico',
        entidad_tipo,
        entidad_id: entidad_tipo === 'proveedor' ? k : hash32(k),
        entidad_nombre: nombreDe(k, miembros[0].p),
        severidad,
        evidencia: [
          { metrica: 'productos_con_quiebre', valor: miembros.length },
          { metrica: 'skus', valor: miembros.map((m) => m.p.sku).join(',') },
          { metrica: 'margen_perdido_total', valor: r2(margen) },
        ],
      });
    }
  };
  sistemico(
    (p) => p.proveedor_id,
    'proveedor',
    (k, p) => `${p.proveedor?.nombre ?? `proveedor ${k}`} (id ${k})`,
  );
  sistemico(
    (p) => p.categoria,
    'categoria',
    (k) => `categoría ${k}`,
  );

  candidatos.sort(
    (a, b) =>
      SEV_RANK[b.severidad] - SEV_RANK[a.severidad] ||
      (b.evidencia.find((e) => e.metrica === 'margen_perdido')?.valor ?? 0) -
        (a.evidencia.find((e) => e.metrica === 'margen_perdido')?.valor ?? 0),
  );

  return {
    candidatos,
    stats: {
      productos: productos.length,
      con_datos_stock: analisis.filter((a) => a.posicionesConfiables).length,
      piso_top_demanda: r4(pisoTop === Infinity ? null : pisoTop),
      candidatos: candidatos.length,
    },
  };
}
