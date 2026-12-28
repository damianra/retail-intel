import { openDb } from '../db.js';
import { listCorridas } from '../models/corridas.model.js';

const digits = (v) => v != null && /^\d+$/.test(v);

export async function list(req, res) {
  const { limit: rawLimit, offset: rawOffset } = req.query;
  if (rawLimit != null && !digits(rawLimit)) {
    return res.status(400).json({ error: 'limit expects an integer in [1, 500]' });
  }
  if (rawOffset != null && !digits(rawOffset)) {
    return res.status(400).json({ error: 'offset expects an integer >= 0' });
  }
  const limit = rawLimit == null ? 50 : Number(rawLimit);
  const offset = rawOffset == null ? 0 : Number(rawOffset);
  if (limit < 1 || limit > 500) {
    return res.status(400).json({ error: 'limit expects an integer in [1, 500]' });
  }
  if (offset > 2 ** 31 - 1) {
    return res.status(400).json({ error: `offset expects an integer <= ${2 ** 31 - 1}` });
  }
  res.json(await listCorridas(await openDb(), { limit, offset }));
}
