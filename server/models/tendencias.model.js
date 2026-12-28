// Read model for /api/intel/trends/* + /api/intel/alertas +
// /api/intel/ejecutivo (task 23, SPEC-08 P3) — computed live over
// raiz + the radar DWH when configured.
import { metricsSummary } from './metrics.model.js';

// chain_id → our cadena label (retail-radar `chains` dimension).
const CHAIN_LABEL = {
  1: 'DIA',
  2: 'COTO',
  3: 'LA_ANONIMA',
  7: 'CARREFOUR',
  8: 'MASONLINE',
};

// Daily promo/price trend per chain over our catalog's EANs —
// aggregated in SQL on v_price_daily (raw scan would be ~200k rows).
export async function tendenciasPrecios(raiz, radar, { dias = 30 } = {}) {
  if (!radar) return { dias, fuente: 'unset', series: [] };
  const eans = (
    await raiz.all('SELECT ean FROM productos WHERE ean IS NOT NULL')
  ).map((r) => String(r.ean));
  const rows = await radar.all(
    `SELECT day::date::text AS day, chain_id,
            count(*)::int AS items,
            count(*) FILTER (WHERE discount_pct > 0)::int AS en_promo,
            avg(discount_pct)::float AS descuento_medio,
            count(*) FILTER (WHERE NOT in_stock)::int AS sin_stock
       FROM v_price_daily
      WHERE day > CURRENT_DATE - ?::int AND ean = ANY(?::text[])
      GROUP BY day, chain_id
      ORDER BY day`,
    [dias, eans],
  );
  const series = new Map();
  for (const r of rows) {
    const cadena = CHAIN_LABEL[r.chain_id] ?? `CHAIN_${r.chain_id}`;
    const s = series.get(cadena) ?? { cadena, puntos: [] };
    s.puntos.push({
      day: r.day,
      items: r.items,
      en_promo: r.en_promo,
      pct_en_promo: r.items ? +(r.en_promo / r.items).toFixed(3) : 0,
      descuento_medio: +(r.descuento_medio ?? 0).toFixed(2),
      sin_stock: r.sin_stock,
    });
    series.set(cadena, s);
  }
  return { dias, fuente: 'radar-pg', series: [...series.values()] };
}

export async function listAlertas(
  raiz,
  { tipo = null, severidad = null, limit = 100 } = {},
) {
  const cond = [];
  const params = [];
  if (tipo) {
    params.push(tipo);
    cond.push(`a.tipo = ?`);
  }
  if (severidad) {
    params.push(severidad);
    cond.push(`a.severidad = ?`);
  }
  params.push(limit);
  return raiz.all(
    `SELECT a.id, a.tipo, a.severidad, a.mensaje, a.leida,
            a.fecha_creacion::text AS fecha,
            p.id AS producto_id, p.sku, p.nombre AS producto
       FROM alertas a
       LEFT JOIN productos p ON p.id = a.producto_id
      ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''}
      ORDER BY a.fecha_creacion DESC, a.id DESC
      LIMIT ?`,
    params,
  );
}

export async function tiposAlertas(raiz) {
  return raiz.all(
    `SELECT tipo, severidad, count(*)::int AS n,
            max(fecha_creacion)::text AS ultima
       FROM alertas GROUP BY tipo, severidad ORDER BY n DESC`,
  );
}

// One-shot exec snapshot: latest OK corrida per agent + severity mix,
// feedback acceptance, and current market-zone distribution counts.
export async function resumenEjecutivo(db, raiz, radar) {
  const corridas = await db.all(
    `SELECT DISTINCT ON (agente)
            id, agente, inicio::text AS inicio, fin::text AS fin,
            items_analizados, recomendaciones_generadas, llm_llamadas,
            ms_total, metadata
       FROM corridas
      WHERE estado = 'ok'
      ORDER BY agente, id DESC`,
  );
  const sev = await db.all(
    `SELECT r.severidad, count(*)::int AS n
       FROM recomendaciones r
       JOIN corridas c ON c.id = r.corrida_id
      WHERE c.id IN (SELECT max(id) FROM corridas WHERE estado = 'ok' GROUP BY agente)
      GROUP BY r.severidad`,
  );
  const { aceptacion } = await metricsSummary(db, { corridas: 20 });
  const alertas = await raiz.get(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE severidad = 'ALTA')::int AS altas,
            count(*) FILTER (WHERE leida = 0)::int AS sin_leer
       FROM alertas`,
  );
  return {
    corridas,
    por_severidad: Object.fromEntries(sev.map((s) => [s.severidad, s.n])),
    aceptacion,
    alertas,
    radar: radar ? 'up' : 'unset',
  };
}
