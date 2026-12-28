// Graph node `leer-quiebres` (SPEC-05) — bulk pull of everything the
// pattern detector needs from mercadoraiz-db through the RO pool:
// products, 90d sales, full movement chain (positions before the
// window anchor it), recent alerts, suppliers + agreed lead times,
// current competitor price range, own price history.
//
// One query per table, grouped into per-product records — the node
// returns plain data so detectar-patrones stays a pure function and
// the graph state serializes.
import { openRaizDb } from '../../server/db.js';

// Lead-time resolution order (framework-quiebres):
// producto_proveedor.lead_dias → supplier (min+max)/2 →
// proveedores.tiempo_entrega_dias.
function resolverLead(ppRows, proveedor) {
  const principal = ppRows.find((r) => r.es_principal === 1) ?? ppRows[0];
  if (principal?.lead_dias != null) {
    return { lead_dias: principal.lead_dias, lead_fuente: 'producto_proveedor' };
  }
  if (proveedor) {
    const { tiempo_entrega_min_dias: min, tiempo_entrega_max_dias: max } = proveedor;
    if (min != null && max != null) {
      return { lead_dias: (min + max) / 2, lead_fuente: 'proveedor_rango' };
    }
    if (proveedor.tiempo_entrega_dias != null) {
      return { lead_dias: proveedor.tiempo_entrega_dias, lead_fuente: 'proveedor' };
    }
  }
  return { lead_dias: null, lead_fuente: null };
}

export async function leerQuiebres({ raiz, dias = 90 } = {}) {
  raiz ??= await openRaizDb();
  const { hoy } = await raiz.get('SELECT CURRENT_DATE::text AS hoy');
  const [productos, ventas, movs, alertas, proveedores, pps, mercado, precios] =
    await Promise.all([
      raiz.all(
        `SELECT id, sku, nombre, ean, categoria, stock_actual, stock_minimo,
                precio_venta, proveedor_id, estado, vida_util_dias
           FROM productos ORDER BY id`,
      ),
      raiz.all(
        `SELECT producto_id, fecha::text AS fecha, SUM(unidades)::int AS unidades
           FROM ventas
          WHERE fecha > CURRENT_DATE - ?::int AND fecha <= CURRENT_DATE
          GROUP BY producto_id, fecha ORDER BY producto_id, fecha`,
        [dias],
      ),
      // Full chain — movements before the window anchor the first days.
      raiz.all(
        `SELECT producto_id, (fecha AT TIME ZONE 'UTC')::date::text AS f,
                cantidad_anterior, cantidad_nueva, tipo_movimiento
           FROM historial_stock ORDER BY producto_id, fecha, id`,
      ),
      raiz.all(
        `SELECT producto_id, tipo, severidad, mensaje,
                fecha_creacion::text AS fecha
           FROM alertas WHERE fecha_creacion > CURRENT_DATE - ?::int`,
        [dias],
      ),
      raiz.all(
        `SELECT id, nombre, tiempo_entrega_dias, tiempo_entrega_min_dias,
                tiempo_entrega_max_dias, confiabilidad_pct
           FROM proveedores WHERE activo = 1`,
      ),
      raiz.all(
        `SELECT producto_id, proveedor_id, costo_unitario, lead_dias, es_principal
           FROM producto_proveedor WHERE activo = 1
          ORDER BY producto_id, es_principal DESC, costo_unitario`,
      ),
      // Current market range: newest snapshot row per (producto, cadena).
      raiz.all(
        `SELECT producto_id, MIN(precio) AS min_mercado, MAX(precio) AS max_mercado
           FROM (SELECT DISTINCT ON (producto_id, cadena)
                        producto_id, cadena, precio
                   FROM precios_competencia
                  ORDER BY producto_id, cadena, fecha_snapshot DESC) vig
          WHERE precio IS NOT NULL GROUP BY producto_id`,
      ),
      raiz.all(
        `SELECT producto_id, precio_anterior, precio_nuevo, motivo,
                (fecha AT TIME ZONE 'UTC')::date::text AS fecha
           FROM precios_historial WHERE fecha > CURRENT_DATE - ?::int
          ORDER BY producto_id, fecha`,
        [dias],
      ),
    ]);

  const groupBy = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      const arr = m.get(r[key]);
      if (arr) arr.push(r);
      else m.set(r[key], [r]);
    }
    return m;
  };
  const ventasPor = groupBy(ventas, 'producto_id');
  const movsPor = groupBy(movs, 'producto_id');
  const alertasPor = groupBy(alertas, 'producto_id');
  const ppPor = groupBy(pps, 'producto_id');
  const preciosPor = groupBy(precios, 'producto_id');
  const mercadoPor = new Map(mercado.map((m) => [m.producto_id, m]));
  const provPor = new Map(proveedores.map((p) => [p.id, p]));

  const records = productos.map((p) => {
    const proveedor = provPor.get(p.proveedor_id) ?? null;
    const ppRows = ppPor.get(p.id) ?? [];
    const principal = ppRows.find((r) => r.es_principal === 1) ?? ppRows[0];
    return {
      ...p,
      proveedor: proveedor ? { id: proveedor.id, nombre: proveedor.nombre } : null,
      costo: principal?.costo_unitario ?? null,
      ...resolverLead(ppRows, proveedor),
      ventasDiarias: ventasPor.get(p.id) ?? [],
      movs: movsPor.get(p.id) ?? [],
      alertas: alertasPor.get(p.id) ?? [],
      preciosHistorial: preciosPor.get(p.id) ?? [],
      mercado: mercadoPor.get(p.id)
        ? {
            min: mercadoPor.get(p.id).min_mercado,
            max: mercadoPor.get(p.id).max_mercado,
          }
        : { min: null, max: null },
    };
  });

  return { hoy, dias, productos: records };
}
