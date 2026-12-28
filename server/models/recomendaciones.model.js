// Persisted agent output (SPEC-07): recommendations default to the
// latest `ok` corrida; `desde`/`corrida_id` open the history; every
// filter is a bind param.

export async function ultimaCorridaOk(db) {
  return db.get(
    "SELECT id FROM corridas WHERE estado = 'ok' ORDER BY id DESC LIMIT 1",
  );
}

export async function listRecomendaciones(
  db,
  { tipo, severidad, desde, corridaId, limit = 100, offset = 0 } = {},
  usuarioId = null,
) {
  const where = [];
  const params = [];
  if (!corridaId && !desde) {
    const ultima = await ultimaCorridaOk(db);
    if (!ultima) return { corrida_id: null, llm: null, total: 0, items: [] };
    corridaId = ultima.id;
  }
  if (corridaId) {
    params.push(corridaId);
    where.push(`r.corrida_id = ?`);
  }
  if (tipo) {
    params.push(tipo);
    where.push('r.tipo = ?');
  }
  if (severidad) {
    params.push(severidad);
    where.push('r.severidad = ?');
  }
  if (desde) {
    params.push(desde);
    where.push('r.created_at >= ?::timestamptz');
  }
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // Whether the corrida narrated with the LLM — drives the
  // "Generated without LLM" badge on the recommendations panel.
  const corrida = corridaId
    ? await db.get('SELECT metadata FROM corridas WHERE id = ?', [corridaId])
    : null;
  const { total } = await db.get(
    `SELECT COUNT(*)::int AS total FROM recomendaciones r ${cond}`,
    params,
  );
  const items = await db.all(
    `SELECT r.id, r.corrida_id, r.tipo, r.entidad_tipo, r.entidad_id,
            r.severidad, r.titulo, r.evidencia, r.accion,
            r.impacto_estimado, r.confianza::float8 AS confianza,
            r.reglas_aplicadas, r.narrativa_md,
            r.created_at::text AS created_at,
            COALESCE(fc.votos_utiles, 0) AS votos_utiles,
            COALESCE(fc.votos_no_utiles, 0) AS votos_no_utiles,
            mf.util AS mi_voto
       FROM recomendaciones r
       LEFT JOIN (
         SELECT recomendacion_id,
                COUNT(*) FILTER (WHERE util)::int AS votos_utiles,
                COUNT(*) FILTER (WHERE NOT util)::int AS votos_no_utiles
           FROM recomendacion_feedback GROUP BY recomendacion_id
       ) fc ON fc.recomendacion_id = r.id
       LEFT JOIN recomendacion_feedback mf
         ON mf.recomendacion_id = r.id AND mf.usuario_id = ?
       ${cond}
       ORDER BY CASE r.severidad WHEN 'critico' THEN 0 WHEN 'rojo' THEN 1
                WHEN 'amarillo' THEN 2 ELSE 3 END, r.id
       LIMIT ? OFFSET ?`,
    [usuarioId, ...params, limit, offset],
  );
  return {
    corrida_id: corridaId ?? null,
    llm: corrida?.metadata?.llm ?? null,
    total,
    items,
  };
}
