// SPEC-03 — read-only client over mercadoraiz-db business data.
// The pool itself lives in db.js (openRaizDb); this module holds the
// higher-level probes shared by /api/info and the agent's preflight.
import { openRaizDb } from '../db.js';
import { RO_TABLES } from '../initdb.js';

// Connectivity + read-access probe across every business table the
// agent reads. Table names come from the code-owned RO_TABLES list —
// never user input — so interpolation is safe.
export async function checkRaizAccess() {
  const raiz = await openRaizDb();
  const counts = {};
  for (const t of RO_TABLES) {
    const { c } = await raiz.get(`SELECT COUNT(*) AS c FROM ${t}`);
    counts[t] = c;
  }
  return counts;
}
