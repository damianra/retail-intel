import 'dotenv/config';
import { createApp } from './app.js';
import {
  closeAuthDb,
  closeDb,
  closeRadarDb,
  closeRaizDb,
  openDb,
} from './db.js';

const PORT = process.env.PORT ?? 4000;
// DB before listen: schema + seed are applied and a down Postgres
// fails fast at boot, not on the first request.
await openDb();
const app = await createApp();
const server = app.listen(PORT, () =>
  console.log(`api at http://localhost:${PORT}`),
);

// Graceful shutdown — `podman stop`/`docker stop` sends SIGTERM and
// escalates to SIGKILL after a timeout; without this handler the
// process hangs on open sockets.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(async () => {
      await Promise.allSettled([
        closeDb(),
        closeRaizDb(),
        closeAuthDb(),
        closeRadarDb(),
      ]);
      process.exit(0);
    });
    // force-exit if sockets linger (keep-alive)
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
