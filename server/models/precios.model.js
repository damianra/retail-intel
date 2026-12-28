// Read-only pricing model for /api/intel/precios/* — computes live
// over mercadoraiz-db via the same nodes the agent uses (SPEC-04/05).
import { fechasVentana } from '../../agent/lib/stock-serie.js';
import { leerPrecios } from '../../agent/nodes/leer-precios.js';
import { analizarPrecios } from '../../agent/nodes/detectar-precios.js';

const ZONAS = ['BAJO_MIN', 'EN_RANGO', 'SOBRE_MAX', 'SIN_DATOS'];

async function base(raiz, radar, dias) {
  const { hoy, productos } = await leerPrecios({ raiz, radar, dias });
  const fechas = fechasVentana(hoy, dias);
  const analisis = productos.map((p) => analizarPrecios(p, fechas));
  return { hoy, analisis };
}

const fila = (a) => ({
  id: a.p.id,
  nombre: a.p.nombre,
  sku: a.p.sku,
  categoria: a.p.categoria,
  precio_venta: a.p.precio_venta,
  costo: a.p.costo,
  min_mercado: a.p.mercado.min,
  max_mercado: a.p.mercado.max,
  indice: a.indice,
  zona: a.zona,
  cadenas_en_promo: a.enPromo,
  cadenas_agresivas: a.cadenasAgresivas,
  demanda_diaria: Number(a.demanda.toFixed(2)),
  cv_demanda: a.cv == null ? null : Number(a.cv.toFixed(3)),
  margen_oportunidad_dia: a.margenOportunidad,
  cadenas: a.p.cadenas.map((c) => ({
    cadena: c.cadena,
    precio: c.precio,
    precio_lista: c.precio_lista,
    en_promo: c.en_promo,
    agresiva: c.agresiva,
    snapshot: c.snapshot,
  })),
});

export async function resumenPrecios(raiz, radar, { dias = 90 } = {}) {
  const { hoy, analisis } = await base(raiz, radar, dias);
  const conDatos = analisis.filter((a) => a.zona !== 'SIN_DATOS');
  const porZona = Object.fromEntries(ZONAS.map((z) => [z, 0]));
  let indices = 0;
  let oportunidad = 0;
  let conPromo = 0;
  let conAgresiva = 0;
  for (const a of analisis) {
    porZona[a.zona] += 1;
    if (a.enPromo > 0) conPromo += 1;
    if (a.agresivas > 0) conAgresiva += 1;
    if (a.indice != null) indices += a.indice;
    if (a.margenOportunidad != null) oportunidad += a.margenOportunidad;
  }
  return {
    hoy,
    dias,
    productos: analisis.length,
    zonas: porZona,
    indice_medio:
      conDatos.length > 0
        ? Number((indices / conDatos.length).toFixed(1))
        : null,
    productos_con_promo_competencia: conPromo,
    productos_con_promo_agresiva: conAgresiva,
    oportunidad_margen_dia:
      oportunidad > 0 ? Number(oportunidad.toFixed(2)) : 0,
  };
}

export async function tablaPrecios(
  raiz,
  radar,
  { dias = 90, zona = null, limit = 50, offset = 0 } = {},
) {
  const { hoy, analisis } = await base(raiz, radar, dias);
  let rows = analisis.map(fila);
  if (zona) rows = rows.filter((r) => r.zona === zona);
  rows.sort((a, b) => (b.indice ?? -Infinity) - (a.indice ?? -Infinity));
  return { hoy, dias, total: rows.length, rows: rows.slice(offset, offset + limit) };
}

export async function cadenasPrecios(raiz, radar, { dias = 90 } = {}) {
  const { hoy, analisis } = await base(raiz, radar, dias);
  const porCadena = new Map();
  for (const a of analisis) {
    for (const c of a.p.cadenas) {
      const s = porCadena.get(c.cadena) ?? {
        cadena: c.cadena,
        productos: 0,
        mas_barata: 0,
        en_promo: 0,
        promos_agresivas: 0,
        dif_total: 0,
        dif_n: 0,
      };
      s.productos += 1;
      if (a.p.mercado.min === c.precio && c.precio < a.p.precio_venta) {
        s.mas_barata += 1;
      }
      if (c.en_promo) s.en_promo += 1;
      if (c.agresiva) s.promos_agresivas += 1;
      if (a.p.precio_venta != null && c.precio != null) {
        s.dif_total += c.precio / a.p.precio_venta;
        s.dif_n += 1;
      }
      porCadena.set(c.cadena, s);
    }
  }
  return {
    hoy,
    dias,
    cadenas: [...porCadena.values()].map((s) => ({
      cadena: s.cadena,
      productos: s.productos,
      mas_barata: s.mas_barata,
      en_promo: s.en_promo,
      promos_agresivas: s.promos_agresivas,
      precio_rel_nuestro:
        s.dif_n > 0 ? Number(((s.dif_total / s.dif_n) * 100).toFixed(1)) : null,
    })),
  };
}
