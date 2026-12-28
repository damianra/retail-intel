// Graph node `leer-precios` (SPEC-04/05 pricing profile) — RO pull
// for the pricing analyst: own price, principal supplier cost, 90d
// daily sales, and per-chain competitor rows.
// Market source (task 22): retail-radar `v_product_prices` live over
// DATABASE_URL_RADAR joined by ean; without it, raiz's
// `precios_competencia` LATEST snapshot only (append-only table —
// never average across snapshots; `precio < precio_lista` = promo).
import { openRadarDb, openRaizDb } from '../../server/db.js';

const CADENA_KEYS = [
  ['dia', 'DIA'],
  ['coto', 'COTO'],
  ['carrefour', 'CARREFOUR'],
  ['laa', 'LA_ANONIMA'],
];

// retail-radar gold view is wide (per-chain columns) — one row per
// canonical product; NULL price = the chain does not carry the item
// in the current snapshot (kept, excluded from math downstream).
async function leerMercadoRadar(radar, eans) {
  const rows = await radar.all(
    `SELECT ean, dia_price, dia_list_price, coto_price, coto_list_price,
            carrefour_price, carrefour_list_price, laa_price, laa_list_price
       FROM v_product_prices WHERE ean = ANY(?::text[])`,
    [eans],
  );
  const byEan = new Map(rows.map((r) => [String(r.ean), r]));
  return (producto) => {
    const r = byEan.get(String(producto.ean));
    if (!r) return [];
    const num = (v) => (v == null ? null : Number(v));
    return CADENA_KEYS.map(([key, cadena]) => {
      const precio = num(r[`${key}_price`]);
      const lista = num(r[`${key}_list_price`]);
      return {
        cadena,
        precio,
        precio_lista: lista,
        en_promo: precio != null && lista != null && precio < lista,
        agresiva: precio != null && lista != null && precio < lista * 0.85,
        snapshot: null, // live current state — stamped by caller
      };
    });
  };
}

export async function leerPrecios({ raiz, radar, dias = 90 } = {}) {
  raiz ??= await openRaizDb();
  // undefined → resolve from env (openRadarDb may itself return null);
  // explicit null forces the precios_competencia fallback.
  if (radar === undefined) radar = await openRadarDb();
  const { hoy } = await raiz.get("SELECT CURRENT_DATE::text AS hoy");

  const [productos, ventas, pps] = await Promise.all([
    raiz.all(
      `SELECT id, ean, nombre, sku, categoria, proveedor_id,
              stock_actual, stock_minimo, precio_venta
         FROM productos`,
    ),
    raiz.all(
      `SELECT producto_id, (fecha AT TIME ZONE 'UTC')::date::text AS fecha,
              sum(unidades) AS unidades
         FROM ventas
        WHERE fecha > CURRENT_DATE - ?::int
        GROUP BY producto_id, fecha`,
      [dias],
    ),
    raiz.all(
      `SELECT producto_id, costo_unitario
         FROM producto_proveedor WHERE activo = 1 AND es_principal = 1`,
    ),
  ]);

  // Latest snapshot per (producto, cadena) — the doc warns never to
  // blend snapshots, so a NULL price in the latest row means
  // "no data" (kept, excluded from envelope/promo math below),
  // NOT a fallback to an older snapshot.
  const mercado = radar
    ? null
    : await raiz.all(
        `SELECT DISTINCT ON (producto_id, cadena)
                producto_id, cadena, precio, precio_lista, fecha_snapshot
           FROM precios_competencia
          ORDER BY producto_id, cadena, fecha_snapshot DESC`,
      );
  const cadenaDe = radar
    ? await leerMercadoRadar(
        radar,
        productos.map((p) => p.ean).filter((e) => e != null).map(String),
      )
    : null;

  const ventasPor = new Map();
  for (const v of ventas) {
    const a = ventasPor.get(v.producto_id) ?? [];
    a.push(v);
    ventasPor.set(v.producto_id, a);
  }
  const mercadoPor = new Map();
  for (const m of mercado ?? []) {
    const a = mercadoPor.get(m.producto_id) ?? [];
    a.push({
      cadena: m.cadena,
      precio: m.precio,
      precio_lista: m.precio_lista,
      en_promo:
        m.precio != null &&
        m.precio_lista != null &&
        m.precio < m.precio_lista,
      agresiva:
        m.precio != null &&
        m.precio_lista != null &&
        m.precio < m.precio_lista * 0.85,
      snapshot: m.fecha_snapshot,
    });
    mercadoPor.set(m.producto_id, a);
  }
  const costoPor = new Map(pps.map((r) => [r.producto_id, r.costo_unitario]));

  const records = productos.map((p) => {
    const cadenas = cadenaDe
      ? cadenaDe(p).map((c) => ({ ...c, snapshot: hoy }))
      : mercadoPor.get(p.id) ?? [];
    const precios = cadenas.map((c) => c.precio).filter((x) => x != null);
    return {
      ...p,
      costo: costoPor.get(p.id) ?? null,
      ventasDiarias: ventasPor.get(p.id) ?? [],
      cadenas,
      mercado: {
        min: precios.length ? Math.min(...precios) : null,
        max: precios.length ? Math.max(...precios) : null,
      },
    };
  });

  return { hoy, dias, productos: records };
}
