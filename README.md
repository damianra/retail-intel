# retail-intel

Batch retail-intelligence agent: reads operational data from
mercado-raiz and competitor prices from retail-radar, detects patterns
deterministically (SQL + statistics) and narrates actionable
recommendations with a small local LLM. Dashboards, not chat.

![How it works](docs/flow-diagram.png)

- Requirements and backlog: `SPEC.md`
- Workflow and conventions: `AGENTS.md`

## Stack

React + Vite + Tailwind (front), Node + Express MVC (API),
PostgreSQL (`retail_intel` DB on the `mercadoraiz-db` container),
Ollama for LLM/embeddings; the batch agent (`agent/`) composes its five nodes as a plain async sequence — `corridas` records run state.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on :5173 (proxies `/api` → :4000) |
| `npm run api` / `dev:api` | API on :4000 (`--watch` variant) |
| `npm run build` | Production build to `dist/` |
| `npx vitest run` | Unit/integration suite |
| `npm run test:e2e` | Playwright suite (Chromium) |
| `npm run initdb` | Create `retail_intel`(+`_test`), RO role + grants, schema + seed |
| `npm run seed` | Seed empty domain tables |
| `npm run agent` | Run an analyst graph once (SPEC-05); `--agente quiebres\|precios` picks the node-set profile (Q3), `--demo` caps narration at 20 candidates, `--limit N` overrides; idempotent per `candidate_hash` — unchanged input → 0 new recommendations |
| `npm run agent:schedule` | Batch scheduler (SPEC-06): `AGENT_CRON` (default `0 6 * * *`, local time) + `AGENT_CRON_PRECIOS` (default `30 6 * * *`) trigger per-profile runs under a PG advisory lock — overlapping schedulers can never double-run; `off`/`AGENT_SCHEDULER_DISABLED=1` disables |
| `npm run rag:reindex` | Re-embed changed knowledge docs (SPEC-04) |

## Dev environment

Requires `podman start mercadoraiz-db` (Postgres :5432) and
`ollama serve` (:11434) for LLM-backed features. Copy `.env.example`
to `.env` and adjust.

- `npm run initdb` creates `retail_intel` + `retail_intel_test`, the
  `retail_intel_ro` role (credentials taken from `DATABASE_URL_RAIZ`),
  its SELECT grants on the mercadoraiz-db business tables, and applies
  `schema.sql` + seed.
- pgvector must be present in the `postgres:16` image — if
  `CREATE EXTENSION vector` fails, install it once:
  `podman exec -u root mercadoraiz-db apt-get install -y postgresql-16-pgvector`.

## Structure

- `src/` — React front (`components/ui.jsx` kit, `lib/api.js` client
  with Bearer + silent-refresh retry, `lib/auth.js` in-memory token +
  `ri_csrf` cookie, path router in `lib/router.jsx`, `pages/` — Home,
  Login, `Quiebres` dashboard at `/intel/quiebres`)
- `server/` — Express MVC (`routes/` auto-mounted on `/api/<name>`,
  `controllers/`, `models/`, `db.js` pool + idempotent `schema.sql`,
  `seed*.js`, `integrations/` — RO pool to mercadoraiz-db,
  competitor DWH client, shared Ollama client, `initdb.js`,
  `knowledge.js` + `knowledge/` — v1 RAG docs seeded on boot,
  `rag.js` — chunking/reindex/retrieval over pgvector)
- `data/` — `articles_sample.csv`, the retail-radar extract that
  mocks the competitor DWH when `COMPETENCIA_DWH_URL` is unset
- `agent/` — batch analyst graph: `nodes/` (leer-quiebres → detectar-patrones → retrieve-contexto → narrar-recomendaciones → persistir), `lib/ejecutar-quiebres.js` orchestrator + `run.js` CLI, RAG reindex, `eval/` golden dataset + `npm run eval` (SPEC-10 — 12 cases, per-field accuracy vs expected tipo/severidad/accion/confianza; `--template` for deterministic runs; EVAL_GATE env, not a CI gate) + `npm run eval:finetuning` (task 25 — data-gated verdict on whether accumulated feedback justifies fine-tuning; see `docs/fine-tuning-eval.md`, current verdict `KEEP_BASE`)
- `e2e/` — Playwright specs · `test/` — API contract tests

## Auth (SPEC-11)

JWT + rotating refresh (bridge-guard pattern) against the shared
`usuarios` table — same users/roles as mercado-raiz (demo passwords
like `admin@mercadorai.com` / `demo-admin-2026` work here too).
Constraint kept absolute: mercadoraiz-db is read-only for us — the
`retail_intel_auth` role (created by `npm run initdb`) can SELECT
`usuarios` and nothing else; `refresh_tokens` + `auth_lockout`
(per-email, 5 fails → 15 min) live in `retail_intel`.

- `POST /api/auth/login` `{email, password}` → `{access_token,
  usuario}` + `ri_refresh` (httpOnly, Path=/api/auth) and `ri_csrf`
  (readable → send as `X-CSRF-Token` on refresh/logout).
- `POST /api/auth/refresh` (cookie + CSRF double-submit) rotates;
  token reuse revokes the whole family.
- `POST /api/auth/logout` revokes; `GET /api/auth/me`.
- Access token: HS256, 15 min, carries `rol` + `token_version`.
- All domain GETs require `Authorization: Bearer`; `requireRole()`
  gates writes as they land (feedback/approvals → tasks 15/16/19).

## Read API (SPEC-07, GET)

`/api/intel/quiebres/*` computes live over mercadoraiz-db through
the RO pool (same replay math as the graph; ~300-600 ms each);
`/api/recomendaciones` and `/api/corridas` read persisted output.

| Endpoint | Returns |
|---|---|
| `GET /api/intel/quiebres/resumen?dias=` | OOS rate, OOS product count, mean days-cover, latest corrida severity mix |
| `GET /api/intel/quiebres/heatmap` | category × ISO-week OOS-rate cells (90d) |
| `GET /api/intel/quiebres/top?dias=&limit=` | worst OOS-rate products + evidence |
| `GET /api/intel/quiebres/proveedores?dias=` | per-supplier OOS, agreed lead, delivery range, reliability |
| `GET /api/intel/quiebres/correlacion-precio?dias=` | `{producto, Δprecio%, Δoos}` scatter points |
| `GET /api/intel/precios/resumen?dias=` | zone distribution (BAJO_MIN/EN_RANGO/SOBRE_MAX/SIN_DATOS), mean index, promo pressure, margin upside |
| `GET /api/intel/precios/tabla?dias=&zona=&limit=&offset=` | per-product market position: price, min/max, index, zone, chain promos |
| `GET /api/intel/precios/cadenas?dias=` | per-chain coverage, cheapest-wins, promo counts, relative price |
| `GET /api/intel/trends/precios?dias=` | daily per-chain promo trend (items, % on promo, mean discount, OOS) over our EANs — `fuente: radar-pg` (live `v_price_daily`) or `unset` |
| `GET /api/intel/alertas?tipo=&severidad=&limit=` | mercado-raiz operating alerts feed, product-joined, newest first + per-type counts for filters |
| `GET /api/intel/ejecutivo` | exec snapshot: latest OK corrida per agent, rec severity mix, acceptance rate, alert backlog, radar status |
| `POST /api/intel/consulta` `{prompt, lang?}` | free-text external query → bridge-guard `/api/ai/analizar` (semáforo classify → obfuscate → route local/cloud); 503 when `BRIDGE_GUARD_*` unset |
| `GET /api/recomendaciones?tipo=&severidad=&desde=&corrida_id=&limit=&offset=` | latest-ok-corrida recs, severity-sorted; `desde`/`corrida_id` for history; `llm` flag + per-item `votos_utiles`/`votos_no_utiles`/`mi_voto` |
| `POST /api/recomendaciones/:id/feedback` | `{util: bool, comentario?}` (zod → 422) — **upsert** per (rec, user): a voter can flip or add a comment later instead of 409ing on duplicates |
| `GET /api/corridas?limit=&offset=` | run history with metrics, newest first |
| `GET /api/metrics` | SPEC-10: run aggregates (ms/tokens/llm_evitadas/valid-JSON rate) + acceptance rate (voted recs marked util — target >60%) |
| `GET /api/reglas?estado=` | versioned business rules (latest version per slug) |
| `POST /api/reglas` `{slug, descripcion, formula?, evidencia?}` | any user proposes → `propuesta` v1 |
| `PATCH /api/reglas/:id` | edit = insert `version+1` propuesta — rows are immutable |
| `POST /api/reglas/:id/aprobar` \| `/rechazar` | `ADMIN`/`APROBADOR` only; approve materializes `knowledge_docs` tipo `regla` → re-indexes so it reaches retrieval → `reglas_aplicadas` |

Param validation → `400`; empty result → `[]`.

Market data source: `DATABASE_URL_RADAR` → live RO read of retail-radar's
`v_product_prices` (task 22, joined to `productos` by EAN); unset →
`precios_competencia` fallback table. `/api/info` reports `radar:
up|down|unset`. Provision the RO role once:
`DATABASE_URL_RADAR_ADMIN=postgres://admin:…@radar:5432/retail_radar npm run initdb`.

## Rules approval UX (SPEC-09)

`/intel/reglas` — HITL queue for versioned business rules: estado
filter chips, `v<N>` version badges, expandable evidencia JSON, and
approve/reject buttons shown only to `ADMIN`/`APROBADOR` (the API
enforces the same gate). Any signed-in user can submit a proposal;
approving materializes the `knowledge_docs` doc and re-indexes it
into the analyst's context.


## Deploy (SPEC-12)

**Target: EC2 `t3.large`/`t3.xlarge` CPU-only.** `Dockerfile` is
multi-stage (build `dist/` → `node server/index.js` serves API+front,
non-root, healthcheck on `/api/health`). `docker-compose.yml` runs
`app` + `agent` (scheduler, same image, `AGENT_CRON`) + `ollama` CPU
container + a one-shot `ollama-pull` for `OLLAMA_MODEL`/`EMBED_MODEL`.
Postgres `mercadoraiz-db` stays external — set `DATABASE_URL_INTEL`,
`DATABASE_URL_RAIZ`, `DATABASE_URL_AUTH`, `JWT_SECRET` in `.env`.

    podman build --format docker -t retail-intel .   # or docker compose up -d

Verified standalone: image boots with env vars → `/api/health` ok,
JWT login + authed endpoints + `dist/` serving all work.

## Dashboard (SPEC-08)

`/intel/quiebres` — stockouts dashboard behind auth: scorecard
(global OOS rate, out-of-stock-now count, red+critical recs, sales
at risk/day), 4-week trend derived from the heatmap, category ×
ISO-week OOS heatmap, top-20 table with severity badge + stock
sparkline, supplier table (agreed lead vs delivery range +
reliability) and a competitor-price × availability SVG scatter.
Window switcher (7/30/90d) drives the windowed endpoints.

The **Agent recommendations** panel (`src/components/RecsPanel.jsx`)
renders the latest corrida's cards — severity chip, `narrativa_md`
paragraphs, `accion`, `impacto_estimado`, confidence, expandable
`evidencia` JSON — with a severity filter and a "Generated without
LLM" badge when `corridas.metadata.llm=false`. Feedback 👍/👎 posts
to `/api/recomendaciones/:id/feedback` (upsert) with an optional
comment after voting.

Sign-in happens at `/login`; `App` restores the session from the
refresh cookie on load and redirects to `/login` on
`ri:unauthorized`.

`/intel/tendencias` — trend panels: weekly OOS rate (global + top-5
categories, derived from the heatmap payload), competitor promo
pressure per chain over the last 30d (live `v_price_daily`
aggregation over our catalog EANs; explicit empty state when
`DATABASE_URL_RADAR` is unset) and recs generated per run per agent.

`/intel/alertas` — operating alerts feed (QUIEBRE, RIESGO_LEAD,
PRECIO_FUERA_MERCADO, PRESION_COMPETITIVA, DEAD_STOCK, VENCIMIENTO)
with type + severity filter chips, product context and unread flags.

`/` (authenticated) — executive snapshot strip: last OK run per
agent with rec counts, acceptance rate and alert backlog.

`/intel/consulta` — external-query console (task 24): free-text
question → `POST /api/intel/consulta` → bridge-guard's semáforo
pipeline (`server/lib/gateway.js` — lazy login + cached 15-min
token + re-login on 401, 30s timeout). The answer card shows the
`ruta` (NUBE/LOCAL/BLOQUEADO) + `classification` (VERDE/AMARILLO/
ROJO) badges. Nothing reaches a cloud LLM without bridge-guard's
classification + obfuscation; unconfigured → explicit 503/error
state.
