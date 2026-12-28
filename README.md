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
Ollama for LLM/embeddings, LangGraph.js for the batch agent (`agent/`).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on :5173 (proxies `/api` → :4000) |
| `npm run api` / `dev:api` | API on :4000 (`--watch` variant) |
| `npm run build` | Production build to `dist/` |
| `npx vitest run` | Unit/integration suite |
| `npm run test:e2e` | Playwright suite (Chromium) |
| `npm run seed` | Seed empty domain tables |
| `npm run agent` | Run the analyst graph once (SPEC-05) |
| `npm run rag:reindex` | Re-embed changed knowledge docs (SPEC-04) |

## Dev environment

Requires `podman start mercadoraiz-db` (Postgres :5432) and
`ollama serve` (:11434) for LLM-backed features. Copy `.env.example`
to `.env` and adjust.

## Structure

- `src/` — React front (`components/ui.jsx` kit, `lib/api.js` client,
  path router in `lib/router.jsx`, `pages/`)
- `server/` — Express MVC (`routes/` auto-mounted on `/api/<name>`,
  `controllers/`, `models/`, `db.js` pool + idempotent `schema.sql`,
  `seed*.js`)
- `agent/` — batch analyst graph (LangGraph.js) + RAG reindex
- `e2e/` — Playwright specs · `test/` — API contract tests
