// Recommendation feedback (SPEC-07/09): one vote per (recomendacion,
// usuario) — POST upserts so a voter can flip 👍→👎 or add a comment
// later instead of 409ing on duplicates.

export async function upsertFeedback(
  db,
  { recomendacionId, usuarioId, util, comentario = null },
) {
  const { rows } = await db.run(
    `INSERT INTO recomendacion_feedback
       (recomendacion_id, usuario_id, util, comentario)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (recomendacion_id, usuario_id)
     DO UPDATE SET util = EXCLUDED.util,
                   comentario = COALESCE(EXCLUDED.comentario,
                                         recomendacion_feedback.comentario),
                   created_at = now()
     RETURNING id, recomendacion_id, usuario_id, util, comentario,
               created_at::text AS created_at`,
    [recomendacionId, usuarioId, util, comentario],
  );
  return rows[0];
}

export async function feedbackCounts(db, recomendacionId) {
  return db.get(
    `SELECT COUNT(*) FILTER (WHERE util)::int AS votos_utiles,
            COUNT(*) FILTER (WHERE NOT util)::int AS votos_no_utiles
       FROM recomendacion_feedback WHERE recomendacion_id = ?`,
    [recomendacionId],
  );
}

export async function existeRecomendacion(db, id) {
  const r = await db.get('SELECT id FROM recomendaciones WHERE id = ?', [id]);
  return r != null;
}
