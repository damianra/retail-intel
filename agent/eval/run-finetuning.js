// CLI wrapper for evaluarFinetuning — pulls live stats and emits the
// scorecard. `npm run eval:finetuning`; exit 1 = FINE_TUNE.
import 'dotenv/config';
import { openDb, closeDb } from '../../server/db.js';
import { evaluarFinetuning } from './fine-tuning-eval.js';

const db = await openDb();
try {
  const fb = await db.get(
    `SELECT count(*)::int AS votos,
            count(*) FILTER (WHERE util)::int AS utiles,
            count(DISTINCT recomendacion_id) FILTER (WHERE util)::int AS recs_utiles,
            count(DISTINCT recomendacion_id)::int AS recs_votadas,
            count(*) FILTER (WHERE comentario IS NOT NULL AND comentario <> '')::int AS con_comentario
       FROM recomendacion_feedback`,
  );
  const llm = await db.get(
    `SELECT coalesce(sum(llm_llamadas), 0)::int AS llamadas,
            coalesce(sum((metadata->>'json_ok')::int), 0)::int AS json_ok,
            coalesce(sum((metadata->>'json_fallidos')::int), 0)::int AS json_fallidos,
            coalesce(sum((metadata->>'llm_fallbacks')::int), 0)::int AS fallbacks,
            count(*)::int AS corridas_ok
       FROM corridas WHERE estado = 'ok'`,
  );
  const recs = await db.get(
    'SELECT count(*)::int AS n FROM recomendaciones',
  );

  const r = evaluarFinetuning({
    votos: fb.votos,
    utiles: fb.utiles,
    recs_utiles: fb.recs_utiles,
    recs_votadas: fb.recs_votadas,
    json_ok: llm.json_ok,
    json_fallidos: llm.json_fallidos,
    fallbacks: llm.fallbacks,
  });
  console.log(
    JSON.stringify(
      {
        fecha: new Date().toISOString(),
        muestra: {
          corridas_ok: llm.corridas_ok,
          llamadas_llm: llm.llamadas,
          recomendaciones: recs.n,
          votos: fb.votos,
          utiles: fb.utiles,
          recs_utiles: fb.recs_utiles,
          recs_votadas: fb.recs_votadas,
          con_comentario: fb.con_comentario,
        },
        ...r,
      },
      null,
      2,
    ),
  );
  process.exitCode = r.veredicto === 'FINE_TUNE' ? 1 : 0;
} finally {
  await closeDb(true);
}
