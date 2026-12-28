// Graph node `persistir` (SPEC-05) — validates each narrated
// recommendation against the zod contract and inserts it under the
// corrida. One tx for the batch: a contract violation aborts the
// whole set rather than persisting a half-narrated run.
import { recomendacionSchema } from '../contrato.js';

export async function persistirRecomendaciones(db, corridaId, recomendaciones) {
  const validadas = recomendaciones.map((r, i) => {
    const parsed = recomendacionSchema.safeParse(r);
    if (!parsed.success) {
      throw new Error(
        `recomendacion[${i}] violates the contract: ${parsed.error.issues[0]?.message}`,
      );
    }
    return parsed.data;
  });
  return db.tx(async (tx) => {
    const stmt = tx.prepare(
      `INSERT INTO recomendaciones
         (corrida_id, tipo, entidad_tipo, entidad_id, severidad, titulo,
          evidencia, accion, impacto_estimado, confianza, reglas_aplicadas,
          narrativa_md)
       VALUES (?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?::jsonb, ?)
       RETURNING id`,
    );
    const ids = [];
    for (const r of validadas) {
      const { rows } = await stmt.run(
        corridaId,
        r.tipo,
        r.entidad_tipo,
        r.entidad_id,
        r.severidad,
        r.titulo,
        JSON.stringify(r.evidencia),
        r.accion,
        r.impacto_estimado,
        r.confianza,
        JSON.stringify(r.reglas_aplicadas),
        r.narrativa_md,
      );
      ids.push(rows[0].id);
    }
    return ids;
  });
}
