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
