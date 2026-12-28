import { openDb } from '../db.js';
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
    await listRecomendaciones(await openDb(), {
      tipo,
      severidad,
      desde: desdeIso,
      corridaId,
      limit,
      offset,
    }),
  );
}
