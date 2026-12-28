// `npm run agent` — one batch run of the analista-quiebres graph
// (SPEC-05/06). Flags: --demo caps narration at 20 candidates,
// --limit N overrides. Idempotent per candidate_hash: unchanged
// input → corrida 'ok' with 0 new recommendations.
import 'dotenv/config';
import { closeDb, closeRaizDb, openDb, openRaizDb } from '../server/db.js';
import { ejecutarQuiebres } from './lib/ejecutar-quiebres.js';

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const demo = args.includes('--demo');
const limit =
  limitIdx !== -1
    ? Number.parseInt(args[limitIdx + 1], 10)
    : demo
      ? 20
      : null;
if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
  console.error('--limit expects a positive integer');
  process.exit(1);
}

const db = await openDb();
const raiz = await openRaizDb();
try {
  const r = await ejecutarQuiebres({
    db,
    raiz,
    limit,
    mode: demo ? 'demo' : 'full',
  });
  if (r.skipped) {
    console.log(
      `corrida ${r.corridaId}: input unchanged since last run — ` +
        `${r.candidatos} candidates, 0 new recommendations`,
    );
  } else {
    console.log(
      `corrida ${r.corridaId}: ${r.candidatos} candidates → ` +
        `${r.generadas} recommendations ` +
        `(llm: ${r.llm ? 'up' : 'template fallback'}) in ${r.ms} ms`,
    );
  }
} catch (err) {
  console.error(`agent run failed: ${err}`);
  process.exitCode = 1;
} finally {
  await closeRaizDb();
  await closeDb();
}
