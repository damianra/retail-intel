// Run history for the corridas table (SPEC-07).

export async function listCorridas(db, { limit = 50, offset = 0 } = {}) {
  const { total } = await db.get('SELECT COUNT(*)::int AS total FROM corridas');
  const items = await db.all(
    `SELECT id, agente, inicio::text AS inicio, fin::text AS fin, estado,
            items_analizados, recomendaciones_generadas, llm_llamadas,
            tokens_in, tokens_out, ms_total, metadata
       FROM corridas ORDER BY id DESC LIMIT ? OFFSET ?`,
    [limit, offset],
  );
  return { total, items };
}
