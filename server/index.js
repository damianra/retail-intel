import 'dotenv/config';
import { createApp } from './app.js';
import { openDb } from './db.js';

const PORT = process.env.PORT ?? 4000;
// DB before listen: schema + seed are applied and a down Postgres
// fails fast at boot, not on the first request.
await openDb();
const app = await createApp();
app.listen(PORT, () => console.log(`api at http://localhost:${PORT}`));
