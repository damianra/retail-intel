// SPEC-10: /api/metrics — persisted-run observability (the harness'
// in-memory accumulator adapted: our corridas outlive the process, so
// the endpoint aggregates the table, not process state).
export async function metricsSummary(db, { corridas = 20 } = {}) {
  const agg = await db.get(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE estado = 'ok')::int AS ok,
       count(*) FILTER (WHERE estado = 'error')::int AS error,
       avg(ms_total)::float AS ms_promedio,
       sum(llm_llamadas)::int AS llm_llamadas,
       sum(tokens_in)::int AS tokens_in,
       sum(tokens_out)::int AS tokens_out,
       coalesce(sum((metadata->>'llm_evitadas')::int), 0)::int AS llm_evitadas,
       coalesce(sum((metadata->>'json_ok')::int), 0)::int AS json_ok,
       coalesce(sum((metadata->>'json_fallidos')::int), 0)::int AS json_fallidos,
       coalesce(sum((metadata->>'llm_fallbacks')::int), 0)::int AS llm_fallbacks
     FROM (SELECT * FROM corridas ORDER BY id DESC LIMIT ?) c`,
    [corridas],
  );
  const ultima = await db.get(
    `SELECT id, estado, inicio, fin, ms_total, items_analizados,
            recomendaciones_generadas, llm_llamadas, tokens_in,
            tokens_out, metadata
       FROM corridas ORDER BY id DESC LIMIT 1`,
  );

  // Acceptance rate: % of voted recommendations marked util at least
  // once, plus raw vote share — the >60% system KPI (SPEC-10.4).
  const acept = await db.get(
    `SELECT
       count(*) FILTER (WHERE util)::int AS votos_utiles,
       count(*)::int AS votos,
       count(DISTINCT r.id) FILTER (WHERE f.util)::int AS recs_utiles,
       count(DISTINCT r.id)::int AS recs_con_votos
     FROM recomendacion_feedback f
     JOIN recomendaciones r ON r.id = f.recomendacion_id`,
  );
  const aceptacion =
    acept.recs_con_votos > 0
      ? acept.recs_utiles / acept.recs_con_votos
      : null;

  return {
    ventana: corridas,
    corridas: agg,
    ultima_corrida: ultima ?? null,
    valid_json_rate:
      agg.json_ok + agg.json_fallidos > 0
        ? agg.json_ok / (agg.json_ok + agg.json_fallidos)
        : null,
    aceptacion: {
      // % recommendations voted useful / voted — KPI target >60%
      tasa: aceptacion,
      votos_utiles: acept.votos_utiles,
      votos: acept.votos,
      recomendaciones_votadas: acept.recs_con_votos,
    },
  };
}
