import { openDb } from '../db.js';
import { listCorridas } from '../models/corridas.model.js';

export async function list(req, res) {
  const limit = Number(req.query.limit ?? 50);
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return res.status(400).json({ error: 'limit expects an integer in [1, 500]' });
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return res.status(400).json({ error: 'offset expects an integer >= 0' });
  }
  res.json(await listCorridas(await openDb(), { limit, offset }));
}
