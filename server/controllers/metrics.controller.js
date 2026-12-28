import { openDb } from '../db.js';
import { metricsSummary } from '../models/metrics.model.js';

export async function resumen(req, res) {
  res.json(await metricsSummary(await openDb()));
}
