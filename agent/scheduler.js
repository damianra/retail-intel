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
import { closeDb, closeRaizDb, openDb, openRaizDb } from '../server/db.js';
import { cronMatches, nextCron, parseCron } from './lib/cron.js';
import { ejecutarQuiebres } from './lib/ejecutar-quiebres.js';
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

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const expr = process.env.AGENT_CRON ?? '0 6 * * *';
  if (DISABLED(process.env.AGENT_SCHEDULER_DISABLED) || DISABLED(expr)) {
    console.log('scheduler disabled (AGENT_SCHEDULER_DISABLED/AGENT_CRON=off)');
    process.exit(0);
  }

  const db = await openDb();
  const raiz = await openRaizDb();
  const run = async () => {
    const { acquired, result } = await withAdvisoryLock(db, () =>
      ejecutarQuiebres({ db, raiz, mode: 'full' }),
    );
    if (!acquired) {
      console.log('scheduler: another run already holds the lock — skipped');
      return;
    }
    const r = result;
    console.log(
      r.skipped
        ? `corrida ${r.corridaId}: input unchanged — 0 new recommendations`
        : `corrida ${r.corridaId}: ${r.candidatos} candidates → ` +
            `${r.generadas} recommendations (llm: ${r.llm ? 'up' : 'template'}) in ${r.ms} ms`,
    );
  };

  const scheduler = createScheduler({ expr, run });
  console.log(
    `scheduler up — expr "${expr}", next run ${nextCron(expr).toISOString()}`,
  );
  scheduler.start();

  const shutdown = async () => {
    scheduler.stop();
    await closeRaizDb();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
