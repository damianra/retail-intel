// `npm run agent` — one batch run of an analyst graph (SPEC-05/06).
// Flags: --agente quiebres|precios (node-set profile, Q3), --demo caps
// narration at 20 candidates, --limit N overrides. Idempotent per
// candidate_hash: unchanged input → corrida 'ok' with 0 new recs.
import 'dotenv/config';
import {
  closeDb,
  closeRadarDb,
  closeRaizDb,
  openDb,
  openRadarDb,
  openRaizDb,
} from '../server/db.js';
import { ejecutarQuiebres } from './lib/ejecutar-quiebres.js';
import { PERFILES } from './perfiles.js';

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const agenteIdx = args.indexOf('--agente');
const perfil = agenteIdx !== -1 ? args[agenteIdx + 1] : 'quiebres';
const spec = PERFILES[perfil];
if (!spec) {
  console.error(`unknown --agente '${perfil}' — expected: ${Object.keys(PERFILES).join(', ')}`);
  process.exit(1);
}
const demo = args.includes('--demo');
const limit =
  limitIdx !== -1
    ? Number(args[limitIdx + 1])
    : demo
      ? 20
      : null;
if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
  console.error('--limit expects a positive integer');
  process.exit(1);
}

const db = await openDb();
const raiz = await openRaizDb();
const radar = await openRadarDb(); // null when unconfigured → mock fallback
try {
  const r = await ejecutarQuiebres({
    db,
    raiz,
    radar,
    leer: spec.leer,
    detectar: spec.detectar,
    agente: spec.agente,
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
  await closeRadarDb();
  await closeRaizDb();
  await closeDb();
}
