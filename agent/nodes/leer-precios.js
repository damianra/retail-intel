// Graph node `leer-precios` (SPEC-04/05 pricing profile) — RO pull
// from mercadoraiz-db for the pricing analyst: own price, principal
// supplier cost, 90d daily sales, and per-chain competitor rows from
// the LATEST snapshot only (append-only table — never average
// across snapshots; `precio < precio_lista` = chain promo).
import { openRaizDb } from '../../server/db.js';

export async function leerPrecios({ raiz, dias = 90 } = {}) {
  raiz ??= await openRaizDb();
  const { hoy } = await raiz.get("SELECT CURRENT_DATE::text AS hoy");

  const [productos, ventas, mercado, pps] = await Promise.all([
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
    // Latest snapshot per (producto, cadena) — the doc warns never to
    // blend snapshots, so a NULL price in the latest row means
    // "no data" (kept, excluded from envelope/promo math below),
    // NOT a fallback to an older snapshot.
    raiz.all(
      `SELECT DISTINCT ON (producto_id, cadena)
              producto_id, cadena, precio, precio_lista, fecha_snapshot
         FROM precios_competencia
        ORDER BY producto_id, cadena, fecha_snapshot DESC`,
    ),
    raiz.all(
      `SELECT producto_id, costo_unitario
         FROM producto_proveedor WHERE activo = 1 AND es_principal = 1`,
    ),
  ]);

  const ventasPor = new Map();
  for (const v of ventas) {
    const a = ventasPor.get(v.producto_id) ?? [];
    a.push(v);
    ventasPor.set(v.producto_id, a);
  }
  const mercadoPor = new Map();
  for (const m of mercado) {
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
    const cadenas = mercadoPor.get(p.id) ?? [];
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
