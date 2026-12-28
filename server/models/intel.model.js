// Live stockout analytics over mercadoraiz-db (SPEC-07). These
// endpoints answer intelligence questions over SOURCE data through
// the RO pool — `dias`/`limit` params are real analysis windows, so
// every number is replayed from the movement chain and sales rows
// (same math as detectar-patrones), never cached guesses. Persisted
// agent output lives in the recomendaciones/corridas models.
//
// Cost note: each call re-pulls the bulk dataset (~150k rows) and
// replays the position series per product — ~300-600 ms. Fine for
// dashboards; if it ever hurts, cache per (hoy, dias), not forever.
import {
  episodiosQuiebre,
  fechasVentana,
  seriePosicionStock,
} from '../../agent/lib/stock-serie.js';
import {
  detectarPatrones,
  SEV_RANK,
} from '../../agent/nodes/detectar-patrones.js';
import { leerQuiebres } from '../../agent/nodes/leer-quiebres.js';

const MAX_DIAS = 90;

// One bulk pull → per-product position series sliced to `dias`,
// plus window sales/demand.
async function baseQuiebres(raiz, dias) {
  const { hoy, productos } = await leerQuiebres({ raiz, dias: MAX_DIAS });
  const fechas = fechasVentana(hoy, MAX_DIAS);
  const corte = fechas.length - dias;
  const desde = fechas[corte];
  const datos = productos.map((p) => {
    const serieFull = seriePosicionStock(p.movs, fechas);
    const unidades = p.ventasDiarias
      .filter((v) => v.fecha >= desde)
      .reduce((a, v) => a + v.unidades, 0);
    return {
      ...p,
      serie: serieFull?.slice(corte) ?? null,
      serieFull,
      unidades,
      demanda: unidades / dias,
    };
  });
  return { hoy, fechas: fechas.slice(corte), datos };
}

const tasaOos = (serie) =>
  serie ? serie.filter((s) => s <= 0).length / serie.length : null;
const diasOos = (serie) =>
  serie ? serie.filter((s) => s <= 0).length : null;

// GET /api/intel/quiebres/resumen — KPIs over the `dias` window:
// mean OOS rate (products with a series), count of products that hit
// zero, mean days-of-cover (products with demand), plus the severity
// mix and id of the latest persisted corrida.
export async function resumenQuiebres(raiz, db, { dias = 30 } = {}) {
  const { hoy, datos } = await baseQuiebres(raiz, dias);
  const conSerie = datos.filter((d) => d.serie);
  const tasas = conSerie.map((d) => tasaOos(d.serie));
  const conDemanda = datos.filter(
    (d) => d.demanda > 0 && d.stock_actual != null,
  );
  // Sales at risk: products currently at zero stock still have demand
  // they cannot serve — daily demand × sell price, summed.
  const sinStock = datos.filter(
    (d) => d.serie && d.serie[d.serie.length - 1] <= 0,
  );
  const ventasRiesgo = sinStock
    .filter((d) => d.demanda > 0 && d.precio_venta != null)
    .reduce((a, d) => a + d.demanda * d.precio_venta, 0);
  const ultima = await db.get(
    "SELECT id, inicio::text AS fecha FROM corridas WHERE estado = 'ok' ORDER BY id DESC LIMIT 1",
  );
  const porSev = ultima
    ? await db.all(
        'SELECT severidad, COUNT(*)::int AS n FROM recomendaciones WHERE corrida_id = ? GROUP BY severidad',
        [ultima.id],
      )
    : [];
  return {
    dias,
    hoy,
    productos: datos.length,
    productos_con_serie: conSerie.length,
    tasa_oos_media:
      tasas.length ? tasas.reduce((a, t) => a + t, 0) / tasas.length : null,
    productos_con_quiebre: tasas.filter((t) => t > 0).length,
    productos_sin_stock: sinStock.length,
    ventas_riesgo_diarias: ventasRiesgo,
    cobertura_media_dias: conDemanda.length
      ? conDemanda.reduce((a, d) => a + d.stock_actual / d.demanda, 0) /
        conDemanda.length
      : null,
    corrida: ultima ?? null,
    por_severidad: Object.fromEntries(porSev.map((r) => [r.severidad, r.n])),
  };
}

// GET /api/intel/quiebres/heatmap — category × ISO-week matrix of
// OOS rate over the full 90d window (12-13 weeks). Flat rows; the UI
// pivots.
export async function heatmapQuiebres(raiz) {
  const { hoy, productos } = await leerQuiebres({ raiz, dias: MAX_DIAS });
  const fechas = fechasVentana(hoy, MAX_DIAS);
  const semanaDe = (f) => {
    const d = new Date(`${f}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)); // Thursday rule
    const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    firstThu.setUTCDate(
      firstThu.getUTCDate() + 3 - ((firstThu.getUTCDay() + 6) % 7),
    );
    const w = 1 + Math.round((d - firstThu) / (7 * 86400000));
    return `${d.getUTCFullYear()}-W${String(w).padStart(2, '0')}`;
  };
  const celdas = new Map(); // `${cat}|${week}` → {oos, dias, productos:Set}
  for (const p of productos) {
    const serie = seriePosicionStock(p.movs, fechas);
    if (!serie) continue;
    for (const [i, f] of fechas.entries()) {
      const key = `${p.categoria ?? '(sin categoría)'}|${semanaDe(f)}`;
      let c = celdas.get(key);
      if (!c) {
        c = { oos: 0, dias: 0, productos: new Set() };
        celdas.set(key, c);
      }
      c.dias++;
      if (serie[i] <= 0) c.oos++;
      c.productos.add(p.id);
    }
  }
  const rows = [...celdas.entries()].map(([k, c]) => {
    const [categoria, semana] = k.split('|');
    return {
      categoria,
      semana,
      tasa_oos: c.oos / c.dias,
      productos: c.productos.size,
      dias: c.dias,
    };
  });
  rows.sort((a, b) =>
    a.categoria.localeCompare(b.categoria) || a.semana.localeCompare(b.semana),
  );
  return { hoy, semanas: [...new Set(rows.map((r) => r.semana))], celdas: rows };
}

// GET /api/intel/quiebres/top?dias=&limit= — worst OOS rates in the
// window with the evidence the dashboard table shows. `severidad` is
// the highest severity detectar-patrones assigned to the product —
// the dashboard badge reuses the canonical classification instead of
// inventing rate thresholds.
export async function topQuiebres(raiz, { dias = 30, limit = 20 } = {}) {
  const { hoy, datos } = await baseQuiebres(raiz, dias);
  const { candidatos } = detectarPatrones({ hoy, dias: MAX_DIAS, productos: datos });
  const sevPorProd = new Map();
  for (const c of candidatos) {
    if (c.entidad_tipo !== 'producto' || c.entidad_id == null) continue;
    const cur = sevPorProd.get(c.entidad_id);
    if (!cur || SEV_RANK[c.severidad] > SEV_RANK[cur]) {
      sevPorProd.set(c.entidad_id, c.severidad);
    }
  }
  const rows = datos
    .filter((d) => d.serie && tasaOos(d.serie) > 0)
    .map((d) => ({
      producto_id: d.id,
      sku: d.sku,
      nombre: d.nombre,
      categoria: d.categoria,
      proveedor: d.proveedor?.nombre ?? null,
      severidad: sevPorProd.get(d.id) ?? null,
      tasa_oos: tasaOos(d.serie),
      dias_oos: diasOos(d.serie),
      episodios: episodiosQuiebre(d.serie)?.length ?? 0,
      stock_actual: d.stock_actual,
      demanda_diaria: d.demanda,
      serie: d.serie,
    }));
  rows.sort((a, b) => b.tasa_oos - a.tasa_oos || b.dias_oos - a.dias_oos);
  return rows.slice(0, limit);
}

// GET /api/intel/quiebres/proveedores — per supplier: mean member
// OOS rate, agreed lead (producto_proveedor.lead_dias avg) and the
// declared delivery range + reliability pct — mercadoraiz-db has no
// purchase-order receipt dates, so "real vs agreed" is expressed as
// reliability score + range, never invented numbers.
export async function proveedoresQuiebres(raiz, { dias = 30 } = {}) {
  const { datos } = await baseQuiebres(raiz, dias);
  const provs = await raiz.all(
    `SELECT id, nombre, tiempo_entrega_dias, tiempo_entrega_min_dias,
            tiempo_entrega_max_dias, confiabilidad_pct
       FROM proveedores WHERE activo = 1`,
  );
  const porProv = new Map();
  for (const d of datos) {
    if (!d.serie || !d.proveedor) continue;
    let a = porProv.get(d.proveedor.id);
    if (!a) {
      a = { tasas: [], leads: [] };
      porProv.set(d.proveedor.id, a);
    }
    a.tasas.push(tasaOos(d.serie));
    if (d.lead_dias != null) a.leads.push(d.lead_dias);
  }
  const mean = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
  return provs.map((p) => {
    const a = porProv.get(p.id);
    return {
      proveedor_id: p.id,
      nombre: p.nombre,
      productos: a?.tasas.length ?? 0,
      tasa_oos_media: a ? mean(a.tasas) : null,
      lead_acordado_d: a ? mean(a.leads) : null,
      entrega_min_d: p.tiempo_entrega_min_dias,
      entrega_max_d: p.tiempo_entrega_max_dias,
      confiabilidad_pct: p.confiabilidad_pct,
    };
  });
}

// GET /api/intel/quiebres/correlacion-precio — points for the
// scatter: competitor min-price Δ% (first vs last snapshot in window)
// vs Δavailability (OOS-rate second half minus first half).
export async function correlacionPrecioQuiebres(raiz, { dias = 90 } = {}) {
  const { hoy, fechas, datos } = await baseQuiebres(raiz, dias);
  const mitad = Math.floor(fechas.length / 2);
  const snaps = await raiz.all(
    `SELECT producto_id,
            (fecha_snapshot AT TIME ZONE 'UTC')::date::text AS f,
            MIN(precio) AS min_precio
       FROM precios_competencia
      WHERE precio IS NOT NULL
        AND fecha_snapshot > CURRENT_DATE - ?::int
      GROUP BY producto_id, 2
      ORDER BY producto_id, f`,
    [dias],
  );
  const porProd = new Map();
  for (const s of snaps) {
    let a = porProd.get(s.producto_id);
    if (!a) {
      a = { first: s.min_precio, last: s.min_precio };
      porProd.set(s.producto_id, a);
    }
    a.last = s.min_precio;
  }
  const puntos = [];
  for (const d of datos) {
    const px = porProd.get(d.id);
    if (!px || px.first == null || px.first === 0 || !d.serie) continue;
    const oosA = tasaOos(d.serie.slice(0, mitad)) ?? 0;
    const oosB = tasaOos(d.serie.slice(mitad)) ?? 0;
    puntos.push({
      producto_id: d.id,
      producto: d.nombre,
      delta_precio_pct: (px.last - px.first) / px.first,
      delta_oos: oosB - oosA,
    });
  }
  return { dias, hoy, puntos };
}
