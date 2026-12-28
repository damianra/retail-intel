import { z } from 'zod';
import { openDb } from '../db.js';
import {
  existeRecomendacion,
  feedbackCounts,
  upsertFeedback,
} from '../models/feedback.model.js';
import { listRecomendaciones } from '../models/recomendaciones.model.js';

const TIPOS = new Set([
  'quiebre_recurrente',
  'riesgo_quiebre',
  'quiebre_sistemico',
  'precio_riesgo',
]);
const SEVERIDADES = new Set(['verde', 'amarillo', 'rojo', 'critico']);

const intParam = (v, def, min, max) => {
  if (v == null) return def;
  // decimal digits only — Number() silently accepts '0x10', '1e3', ' '
  if (!/^\d+$/.test(v)) return { error: `expects an integer in [${min}, ${max}]` };
  const n = Number(v);
  if (n < min || n > max) {
    return { error: `expects an integer in [${min}, ${max}]` };
  }
  return n;
};

export async function list(req, res) {
  const { tipo, severidad, desde } = req.query;
  if (tipo && !TIPOS.has(tipo)) {
    return res.status(400).json({ error: `invalid tipo: ${tipo}` });
  }
  if (severidad && !SEVERIDADES.has(severidad)) {
    return res.status(400).json({ error: `invalid severidad: ${severidad}` });
  }
  if (desde && Number.isNaN(Date.parse(desde))) {
    return res.status(400).json({ error: `invalid desde: ${desde}` });
  }
  // Normalize to ISO before binding — JS accepts '2020-02-30' and
  // 'Dec 25' but Postgres rejects them; raw binding would 500.
  const desdeIso = desde ? new Date(desde).toISOString() : null;
  const corridaId = intParam(req.query.corrida_id, null, 1, 2 ** 31 - 1);
  const limit = intParam(req.query.limit, 100, 1, 500);
  const offset = intParam(req.query.offset, 0, 0, 2 ** 31 - 1);
  for (const [name, v] of Object.entries({ corrida_id: corridaId, limit, offset })) {
    if (v?.error) {
      return res.status(400).json({ error: `${name} ${v.error}` });
    }
  }
  res.json(
    await listRecomendaciones(
      await openDb(),
      {
        tipo,
        severidad,
        desde: desdeIso,
        corridaId,
        limit,
        offset,
      },
      req.usuario.id,
    ),
  );
}

// POST /api/recomendaciones/:id/feedback {util, comentario?} — upsert
// per (recomendacion, usuario): a voter can flip or comment later
// instead of getting a 409 (decision documented in README).
const feedbackSchema = z.object({
  util: z.boolean(),
  comentario: z.string().trim().max(2000).nullish(),
});

export async function feedback(req, res) {
  const id = intParam(req.params.id, null, 1, 2 ** 31 - 1);
  if (id?.error || id == null) {
    return res.status(400).json({ error: 'id expects a positive integer' });
  }
  const parsed = feedbackSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(422)
      .json({ error: 'invalid feedback', issues: parsed.error.issues });
  }
  const db = await openDb();
  if (!(await existeRecomendacion(db, id))) {
    return res.status(404).json({ error: 'recomendacion not found' });
  }
  const row = await upsertFeedback(db, {
    recomendacionId: id,
    usuarioId: req.usuario.id,
    util: parsed.data.util,
    comentario: parsed.data.comentario ?? null,
  });
  const counts = await feedbackCounts(db, id);
  res.json({
    feedback: row,
    mi_voto: row.util,
    ...counts,
  });
}
