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
    where.push(`corrida_id = ?`);
  }
  if (tipo) {
    params.push(tipo);
    where.push('tipo = ?');
  }
  if (severidad) {
    params.push(severidad);
    where.push('severidad = ?');
  }
  if (desde) {
    params.push(desde);
    where.push('created_at >= ?::timestamptz');
  }
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // Whether the corrida narrated with the LLM — drives the
  // "Generated without LLM" badge on the recommendations panel.
  const corrida = corridaId
    ? await db.get('SELECT metadata FROM corridas WHERE id = ?', [corridaId])
    : null;
  const { total } = await db.get(
    `SELECT COUNT(*)::int AS total FROM recomendaciones ${cond}`,
    params,
  );
  const items = await db.all(
    `SELECT id, corrida_id, tipo, entidad_tipo, entidad_id, severidad,
            titulo, evidencia, accion, impacto_estimado,
            confianza::float8 AS confianza,
            reglas_aplicadas, narrativa_md, created_at::text AS created_at
       FROM recomendaciones ${cond}
       ORDER BY CASE severidad WHEN 'critico' THEN 0 WHEN 'rojo' THEN 1
                WHEN 'amarillo' THEN 2 ELSE 3 END, id
       LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return {
    corrida_id: corridaId ?? null,
    llm: corrida?.metadata?.llm ?? null,
    total,
    items,
  };
}
