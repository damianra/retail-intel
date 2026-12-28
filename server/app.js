import express from 'express';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { requestLogger } from './log.js';
import { rateLimit, securityHeaders } from './security.js';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Base Express app. Auto-mount convention: every
 * server/routes/<name>.js exporting a default Router is mounted on
 * /api/<name> — adding an endpoint means adding a file, nothing to
 * register.
 */
export async function createApp() {
  // The pool is a singleton: if index.js/tests already ran openDb()
  // this is a memoized no-op; otherwise it applies schema + seed.
  await openDb();
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(securityHeaders);

  const corsOrigin = process.env.CORS_ORIGIN;
  if (corsOrigin) {
    app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', corsOrigin);
      // X-CSRF-Token: refresh/logout double-submit; credentials:
      // the httpOnly refresh cookie must travel cross-origin too.
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-CSRF-Token',
      );
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  // Logger before rate limit: 429s also get logged (useful to spot
  // abuse, not only successful traffic).
  app.use(requestLogger);
  // Writes: 20/min per IP. API_RATE_LIMIT raises it in CI — e2e tests
  // share one IP and accumulate mutations.
  app.use(
    '/api',
    rateLimit({ windowMs: 60_000, max: Number(process.env.API_RATE_LIMIT ?? 20) }),
  );

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  const routesDir = join(here, 'routes');
  for (const file of readdirSync(routesDir)) {
    if (!file.endsWith('.js')) continue;
    const name = file.slice(0, -3);
    const { default: router } = await import(`./routes/${name}.js`);
    app.use(`/api/${name}`, router);
  }

  // Static frontend build (fullstack): dist/ (Vite) or out/ (Next
  // export) in the project root — first one that exists.
  const staticDir = ['dist', 'out'].map((d) => join(here, '..', d)).find((d) => existsSync(join(d, 'index.html')));
  if (staticDir) {
    app.use(express.static(staticDir));
  }
  const indexHtml = staticDir ? join(staticDir, 'index.html') : null;

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

  // SPA fallback: GETs that are not /api or static files → index.html.
  if (indexHtml) {
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(indexHtml);
    });
  }

  // eslint-disable-next-line no-unused-vars -- Express recognizes the error handler by arity
  app.use((err, req, res, next) => {
    console.error(err);
    const status = err.status ?? 500;
    // 500s answer generically — err.message may leak internals.
    res
      .status(status)
      .json({ error: status < 500 ? err.message : 'internal error' });
  });
  return app;
}
