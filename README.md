# retail-intel

Batch retail-intelligence agent: reads operational data from
mercado-raiz and competitor prices from retail-radar, detects patterns
deterministically (SQL + statistics) and narrates actionable
recommendations with a small local LLM. Dashboards, not chat.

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
| `npm run agent` | Run the analyst graph once (SPEC-05); `--demo` caps narration at 20 candidates, `--limit N` overrides; idempotent per `candidate_hash` — unchanged input → 0 new recommendations |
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

- `src/` — React front (`components/ui.jsx` kit, `lib/api.js` client,
  path router in `lib/router.jsx`, `pages/`)
- `server/` — Express MVC (`routes/` auto-mounted on `/api/<name>`,
  `controllers/`, `models/`, `db.js` pool + idempotent `schema.sql`,
  `seed*.js`, `integrations/` — RO pool to mercadoraiz-db,
  competitor DWH client, shared Ollama client, `initdb.js`,
  `knowledge.js` + `knowledge/` — v1 RAG docs seeded on boot,
  `rag.js` — chunking/reindex/retrieval over pgvector)
- `data/` — `articles_sample.csv`, the retail-radar extract that
  mocks the competitor DWH when `COMPETENCIA_DWH_URL` is unset
- `agent/` — batch analyst graph: `nodes/` (leer-quiebres → detectar-patrones → retrieve-contexto → narrar-recomendaciones → persistir), `lib/ejecutar-quiebres.js` orchestrator + `run.js` CLI, RAG reindex
- `e2e/` — Playwright specs · `test/` — API contract tests

## Read API (SPEC-07, GET — JWT auth lands in task 11)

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
| `GET /api/recomendaciones?tipo=&severidad=&desde=&corrida_id=&limit=&offset=` | latest-ok-corrida recs, severity-sorted; `desde`/`corrida_id` for history |
| `GET /api/corridas?limit=&offset=` | run history with metrics, newest first |

Param validation → `400`; empty result → `[]`.
