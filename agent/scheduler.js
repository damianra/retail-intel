// `npm run agent:schedule` — batch scheduler (SPEC-06). Ticks on a
// poll interval; when the cron expr matches the current minute it
// triggers one analyst run under a PG advisory lock — overlapping
// schedulers and overlapping ticks can never double-run.
//
// Env:
//   AGENT_CRON              5-field cron expr (default `0 6 * * *`,
//                           after the nightly DWH sync). `off`
//                           disables the scheduler.
//   AGENT_SCHEDULER_DISABLED  `1|true|off` also disables (dev).
import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import {
  closeDb,
  closeRadarDb,
  closeRaizDb,
  openDb,
  openRadarDb,
  openRaizDb,
} from '../server/db.js';
import { cronMatches, nextCron, parseCron } from './lib/cron.js';
import { ejecutarQuiebres } from './lib/ejecutar-quiebres.js';
import { PERFILES } from './perfiles.js';
import { withAdvisoryLock } from './lib/lock.js';

const DISABLED = (v) =>
  ['1', 'true', 'off'].includes((v ?? '').toLowerCase());

// Testable core: `run` is the unit of work, the lock the mutual
// exclusion; the timer only decides WHEN to attempt a run.
export function createScheduler({ expr, run, intervalMs = 30_000, log = console.log }) {
  parseCron(expr); // fail fast on a malformed expr
  let timer = null;
  let lastMinute = -1;
  const tick = async () => {
    const now = new Date();
    const minuteKey = Math.floor(now.getTime() / 60_000);
    // Dedupe ticks inside the same minute (interval drift).
    if (minuteKey === lastMinute || !cronMatches(expr, now)) return;
    lastMinute = minuteKey;
    await run();
  };
  return {
    tick,
    start() {
      timer = setInterval(() => {
        tick().catch((e) => log(`scheduler tick failed: ${e}`));
      }, intervalMs);
      if (timer.unref) timer.unref();
      return this;
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}

// Per-profile schedules (SPEC-06 + Q3): quiebres nightly, precios
// 30min later — after the DWH sync both snapshots are fresh.
const JOB_EXPRS = {
  quiebres: process.env.AGENT_CRON ?? '0 6 * * *',
  precios: process.env.AGENT_CRON_PRECIOS ?? '30 6 * * *',
};

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  // AGENT_SCHEDULER_DISABLED kills everything; `off` on a single job
  // disables just that profile.
  if (
    DISABLED(process.env.AGENT_SCHEDULER_DISABLED) ||
    Object.values(JOB_EXPRS).every(DISABLED)
  ) {
    console.log('scheduler disabled (AGENT_SCHEDULER_DISABLED/all jobs off)');
    process.exit(0);
  }

  const db = await openDb();
  const raiz = await openRaizDb();
  const radar = await openRadarDb();
  const runFor = (perfil) => async () => {
    const spec = PERFILES[perfil];
    const { acquired, result } = await withAdvisoryLock(db, () =>
      ejecutarQuiebres({
        db,
        raiz,
        radar,
        leer: spec.leer,
        detectar: spec.detectar,
        agente: spec.agente,
        mode: 'full',
      }),
    );
    if (!acquired) {
      console.log(`scheduler[${perfil}]: lock held — skipped`);
      return;
    }
    const r = result;
    console.log(
      r.skipped
        ? `corrida ${r.corridaId} [${spec.agente}]: input unchanged — 0 new recommendations`
        : `corrida ${r.corridaId} [${spec.agente}]: ${r.candidatos} candidates → ` +
            `${r.generadas} recommendations (llm: ${r.llm ? 'up' : 'template'}) in ${r.ms} ms`,
    );
  };

  const jobs = Object.entries(JOB_EXPRS).map(([perfil, e]) => ({
    expr: e,
    run: runFor(perfil),
  }));
  const schedulers = [];
  for (const j of jobs) {
    if (DISABLED(j.expr)) continue;
    const s = createScheduler({ expr: j.expr, run: j.run });
    console.log(
      `scheduler up — expr "${j.expr}", next run ${nextCron(j.expr).toISOString()}`,
    );
    s.start();
    schedulers.push(s);
  }
  if (!schedulers.length) {
    console.log('scheduler: all schedules disabled');
    process.exit(0);
  }

  const shutdown = async () => {
    schedulers.forEach((s) => s.stop());
    await closeRadarDb();
    await closeRaizDb();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
