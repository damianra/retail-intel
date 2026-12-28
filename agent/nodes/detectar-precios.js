// Graph node `detectar-precios` (SPEC-04/05 pricing profile) — pure
// function over the `leer-precios` payload. Per product: market
// zone, IPR, chain promo state and demand stats → `precio_riesgo`
// candidates. Thresholds are the pricing-competencia framework doc:
// aggressive promo = >15% under list; margin opportunity = index
// <85 on stable demand; pressure = SOBRE_MAX on a top-quintile
// product while a chain runs an aggressive promo.
import { fechasVentana } from '../lib/stock-serie.js';
import {
  estadisticasDemanda,
  indicePrecio,
  posicionPrecio,
} from '../lib/demanda.js';

// aggressive promo (>15% under list) is flagged per chain row in
// leer-precios — the 0.85 factor lives there with the data.
const INDICE_OPORTUNIDAD = 85;
const INDICE_FUGA = 70; // deep undercut — leak regardless of demand shape
const CV_ESTABLE = 0.5;
const PISO_TOP_DEMANDA = 0.8; // p80 quintile of moving products

const r2 = (n) => (n == null || !Number.isFinite(n) ? null : Number(n.toFixed(2)));
const r4 = (n) => (n == null || !Number.isFinite(n) ? null : Number(n.toFixed(4)));

// Per-product pricing analysis — also consumed by the API model.
export function analizarPrecios(producto, fechas) {
  const serie = fechas.map(
    (f) =>
      producto.ventasDiarias.find((v) => v.fecha === f)?.unidades ?? 0,
  );
  const { demanda, cv, tendencia } = estadisticasDemanda(serie);

  const zona = posicionPrecio(
    producto.precio_venta,
    producto.mercado.min,
    producto.mercado.max,
  );
  const indice = indicePrecio(producto.precio_venta, producto.mercado.min);
  const enPromo = producto.cadenas.filter((c) => c.en_promo);
  const agresivas = producto.cadenas.filter((c) => c.agresiva);
  // Rough upside for a BAJO_MIN margin leak: raising to ~2% under
  // market min keeps cheapest-position claim; $/day = gap × demand.
  const margenOportunidad =
    zona === 'BAJO_MIN' &&
    producto.mercado.min != null &&
    producto.costo != null
      ? r2(
          Math.max(
            0,
            producto.mercado.min * 0.98 - producto.precio_venta,
          ) * demanda,
        )
      : null;

  return {
    p: producto,
    demanda,
    cv,
    tendencia,
    zona,
    indice,
    enPromo: enPromo.length,
    agresivas: agresivas.length,
    cadenasAgresivas: agresivas.map((c) => c.cadena),
    margenOportunidad,
  };
}

function clasificar(a, esTop) {
  const { zona, indice, agresivas } = a;
  if (zona === 'SOBRE_MAX') {
    if (esTop && agresivas > 0) {
      return { severidad: 'critico', senal: 'PRESION_COMPETITIVA' };
    }
    if (esTop) return { severidad: 'rojo', senal: 'SOBRE_MAX_TOP' };
    return { severidad: 'amarillo', senal: 'SOBRE_MAX' };
  }
  if (zona === 'BAJO_MIN') {
    if (indice != null && indice < INDICE_FUGA) {
      return { severidad: 'rojo', senal: 'SUBVALUADO' };
    }
    if (
      indice != null &&
      indice < INDICE_OPORTUNIDAD &&
      a.cv != null &&
      a.cv < CV_ESTABLE &&
      a.demanda > 0
    ) {
      return { severidad: 'amarillo', senal: 'OPORTUNIDAD_MARGEN' };
    }
  }
  // Promo shadow watch: in-range but a top product faces aggressive
  // chain promos — demand can snap when the promo ends.
  if (zona === 'EN_RANGO' && esTop && agresivas > 0) {
    return { severidad: 'verde', senal: 'PROMO_SOMBRA' };
  }
  return null;
}

function evidenciaPrecio(a, esTop) {
  const ev = [
    { metrica: 'zona_precio', valor: a.zona },
    { metrica: 'indice_precio', valor: a.indice },
    { metrica: 'precio_venta', valor: a.p.precio_venta },
    { metrica: 'min_mercado', valor: a.p.mercado.min },
    { metrica: 'max_mercado', valor: a.p.mercado.max },
    { metrica: 'cadenas_en_promo', valor: a.enPromo },
    { metrica: 'cadenas_promo_agresiva', valor: a.agresivas },
    {
      metrica: 'cadenas_agresivas',
      valor: a.cadenasAgresivas.join(',') || null,
    },
    { metrica: 'demanda_diaria', valor: r4(a.demanda) },
    { metrica: 'cv_demanda', valor: r4(a.cv) },
    { metrica: 'tendencia_diaria', valor: r4(a.tendencia) },
    { metrica: 'top_demanda', valor: esTop ? 1 : 0 },
    { metrica: 'margen_oportunidad_dia', valor: a.margenOportunidad },
  ];
  return ev.filter((e) => e.valor != null);
}

export function detectarPrecios({ hoy, dias, productos }) {
  const fechas = fechasVentana(hoy, dias);
  const analisis = productos.map((p) => analizarPrecios(p, fechas));

  const demandas = analisis
    .map((a) => a.demanda)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const pisoTop = demandas.length
    ? demandas[Math.floor(demandas.length * PISO_TOP_DEMANDA)]
    : Infinity;

  const candidatos = [];
  for (const a of analisis) {
    const esTop = a.demanda >= pisoTop && a.demanda > 0;
    const c = clasificar(a, esTop);
    if (!c) continue;
    candidatos.push({
      tipo: 'precio_riesgo',
      entidad_tipo: 'producto',
      entidad_id: a.p.id,
      entidad_nombre: `${a.p.nombre} (${a.p.sku})`,
      severidad: c.severidad,
      evidencia: [
        { metrica: 'senal', valor: c.senal },
        ...evidenciaPrecio(a, esTop),
      ],
    });
  }
  return { candidatos, analisis };
}
