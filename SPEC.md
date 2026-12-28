# SPEC — RETAIL-INTEL

> Status: **draft under review**. Each SPEC can be reviewed
> independently; mark with ✔/✘ or comments and it gets adjusted before
> coding starts. Implementation tasks derive from these SPECs (see §
> Prioritized backlog at the end).

Related documents: `AGENTS.md` (workflow and sibling-repo reuse),
`mercado-raiz/SPEC.md` (SPECs 21/22/26/27/32 — competitor and demand
data), `bridge-guard/README.md` (local LLM + gateways pattern).

---

## 0. Vision and context

**retail-intel** is the analytical brain of Damian's retail
ecosystem: it reads operational data from mercado-raiz and competitor
prices from retail-radar, detects patterns **deterministically**
(SQL + statistics), and uses a **small local LLM** only to narrate
actionable recommendations shown on per-business-area dashboards.

It is not a chatbot or a conversational agent. It is a **data-analyst
batch pipeline**: it runs on a schedule, persists its outputs, and the
user reads them on dashboards. It "learns" through versioned business
rules approved by a human, not by self-modification.

```
┌──────────────┐        ┌──────────────────┐        ┌─────────────┐
│ retail-radar │  DWH   │  mercado-raiz     │        │  Ollama     │
│ (competitors)│───────▶│  mercadoraiz-db   │        │  (local)    │
└──────────────┘        └────────┬─────────┘        └──────┬──────┘
                                 │ RO pool                 │
                                 ▼                         │
                        ┌─────────────────┐   narration    │
                        │  retail-intel   │◀───────────────┘
                        │  batch agent    │   embeddings   │
                        │  + dashboards   │◀───────────────┘
                        └────────┬────────┘
                                 │ RW
                                 ▼
                        ┌─────────────────┐
                        │  retail_intel   │  pgvector
                        │  (same cont.)   │  recommendations
                        └─────────────────┘  rules + feedback
```

**Governing principle** (inherited from bridge-guard): *every number
the user sees is computed by code; the LLM only narrates and
classifies — never arithmetic or business rules*.

---

## Decisions made (no review needed unless objection)

| # | Decision | Value |
|---|---|---|
| D1 | Repo | `retail-intel`, sibling of mercado-raiz/bridge-guard; meant to couple the apps later |
| D2 | Stack | React+Vite+Tailwind, Node+Express MVC, PostgreSQL — MetaBuilder conventions |
| D3 | Competitor data | retail-radar DWH reachable over the network; dev may use mock CSV (`competencia-dwh.js` pattern). Task 22: direct RO pool to `retail_radar.v_product_prices` for the pricing path; `precios_competencia` remains the fallback + the quiebres price↔OOS correlation source (radar price history via `price_snapshots` is task-23 scope) |
| D4 | Specialization | RAG + versioned rules + domain prompts. **No fine-tuning** until we have our own dataset |
| D5 | Vector store | `pgvector` in the existing Postgres |
| D6 | LLM | **small, CPU-friendly** — aimed at low-resource EC2 (see SPEC-05 §Model) |
| D7 | UX | Dashboards, not chat |
| D8 | Deployment | 100% offline in phases 1-3; bridge-guard = future external gateway |

### Local environment (dev)

- Ollama already runs on `:11434` with: `qwen2.5:3b`
  (classification/triage — proven in bridge-guard), `qwen3:8b`
  (narration — used by harness-langgraph), `qwen3:30b-a3b` (batch runs
  only, CPU+RAM offload), `nomic-embed-text` (RAG embeddings).
- RTX 3060 Ti 8GB GPU → realistic ceiling 8B Q4 live; 30B-A3B only
  for batch/offline runs.

### Design origin (context)

- The ecosystem is already Node + PG + Ollama: no FastAPI/Chroma/Llama
  or new frameworks are introduced.
- Specialization is context (RAG + versioned rules + domain prompts),
  not weight pruning or fine-tuning.
- mercado-raiz already provides: a working LangGraph agent,
  `precios_competencia`/`precios_historial` tables, DWH sync
  (`competencia-dwh.js`), alerts, FEFO, roles and scorecard — reuse
  before rewriting.

---

## SPEC-01 · Skeleton and stack

### Requirements

1. Standard MetaBuilder structure: `src/` (React), `server/`
   (Express MVC: routes → controllers → models), `server/schema.sql`
   idempotent, `server/seed*.js`, `.env` / `.env.example`.
2. `src/components/ui.jsx` copied from the skeleton (Section, Card,
   EmptyState, ErrorState, FormShell…) — same UI rules as
   mercado-raiz (buttons disabled until changes, fallbacks, no empty
   URLs, lucide-react, neutral palette + 1 accent).
3. npm commands: `dev` (5173), `api`/`dev:api` (4000), `build`,
   `vitest run`, `test:e2e`, `seed`, `agent` (runs the graph once),
   `rag:reindex`.
4. `.env.example` declares: `DATABASE_URL_INTEL`, `DATABASE_URL_RAIZ`
   (RO), `COMPETENCIA_DWH_URL` (optional → mock), `OLLAMA_URL`,
   `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `EMBED_MODEL`, `JWT_SECRET`,
   `PORT`, `CORS_ORIGIN`.
5. Project `AGENTS.md` with the same workflow rules (SPEC → branch →
   semantic PR → review → merge).

### Verified by

- `npm run build` + `npm run dev` + `npm run api` all start.
- `npx vitest run` green with skeleton smoke tests.

---

## SPEC-02 · Data model (`retail_intel`)

New `retail_intel` DB in the `mercadoraiz-db` container (same pattern
as bridge-guard with its `bridgeguard` DB). `pgvector` extension
enabled.

### Tables

| Table | Purpose | Key columns |
|---|---|---|
| `knowledge_docs` | Versioned domain documents | `id, slug UNIQUE, titulo, tipo ('framework'\|'playbook'\|'criterio'\|'regla'), contenido_md, version INT, estado ('borrador'\|'aprobado'\|'rechazado'), aprobado_por, created_at, updated_at` |
| `knowledge_chunks` | Chunks + embeddings | `id, doc_id→knowledge_docs, seq, texto, embedding vector(768)` |
| `corridas` | One agent run | `id, agente, inicio, fin, estado, items_analizados, recomendaciones_generadas, llm_llamadas, tokens_in, tokens_out, ms_total, metadata JSONB` |
| `recomendaciones` | Persisted agent output | `id, corrida_id→corridas, tipo, entidad_tipo ('producto'\|'categoria'\|'proveedor'), entidad_id, severidad ('verde'\|'amarillo'\|'rojo'\|'critico'), titulo, evidencia JSONB, accion, impacto_estimado, confianza NUMERIC(3,2), reglas_aplicadas JSONB, narrativa_md, created_at` |
| `recomendacion_feedback` | Human evaluation | `id, recomendacion_id, util BOOL, comentario, usuario_id, created_at` |
| `reglas_negocio` | Learned rules, HITL | `id, slug, descripcion, formula TEXT, origen ('manual'\|'sugerida'), estado ('propuesta'\|'aprobada'\|'rechazada'\|'activa'\|'deprecada'), version, propuesta_por, aprobada_por, evidencia JSONB, created_at, updated_at` |

### Requirements

1. Idempotent `schema.sql`; `CREATE EXTENSION IF NOT EXISTS vector`.
2. Indexes: `ivfflat`/`hnsw` on `knowledge_chunks.embedding`;
   `recomendaciones(entidad_tipo, entidad_id, created_at)`;
   `recomendaciones(corrida_id)`; `reglas_negocio(estado)`.
3. FKs to `usuarios` in `mercadoraiz-db` are **not** created (cross-DB
   not allowed) — `usuario_id`/`aprobado_por` store the id without FK
   and the backend resolves the name through the RO pool.
4. Seed: knowledge docs v1 (SPEC-04) as `knowledge_docs` with
   `estado='aprobado'`, `origen='manual'`.

### Verified by

- `npm run seed` on an empty DB leaves docs + indexed chunks.
- Idempotent migration (running it twice doesn't fail or duplicate).

---

## SPEC-03 · External data clients

### Requirements

1. **RO pool to `mercadoraiz-db`**: reads `productos`, `ventas`,
   `historial_stock`, `alertas`, `lotes`, `proveedores`,
   `producto_proveedor`, `precios_competencia`, `precios_historial`.
   Dedicated read-only PG user (`retail_intel_ro`).
2. **Competitor DWH client**: same contract as
   `mercado-raiz/server/integrations/competencia-dwh.js`
   (`{fecha_snapshot, items:[{ean, cadena, sku_cadena, precio,
   precio_lista}]}`). Without `COMPETENCIA_DWH_URL` → mock from CSV
   (same file/contract mercado-raiz uses).
3. **Shared Ollama client**: `generate(model, prompt, opts)` and
   `embed(model, textos[])` with `OLLAMA_TIMEOUT_MS`, retry ×1, and a
   **deterministic fallback** — if Ollama doesn't respond, the run
   persists recommendations with template-based narrative
   (`narrativa_md` generated by template, marked
   `metadata.llm=false`).
4. Never interpolated queries — always prepared statements.

### Verified by

- Tests with stubbed pools; contract test for the DWH mock;
- test: Ollama down → run completes with template narrative +
  `llm_llamadas=0`.

---

## SPEC-04 · Knowledge base (RAG)

### v1 docs (seed — adapt the content, don't copy it from elsewhere)

| slug | tipo | Content |
|---|---|---|
| `framework-quiebres` | framework | OOS rates, safety stock, reorder point, severity traffic-light, RCA — **with mercado-raiz's real thresholds** |
| `playbooks-quiebres` | playbook | Recurring top-seller, unplanned promo, systemic stockout by category/supplier |
| `pricing-competencia` | framework | IPR, estimated elasticity, price→demand→stockout impact, alert signals |
| `criterios-evaluacion` | criterio | Recommendation quality rubric (relevance/actionable/data/impact/priority, 0-10 each) |
| `reglas-negocio-base` | regla | PO >$50k → approval, FEFO, DEAD_STOCK, SOBRE_MAX, per-supplier lead times |

### Requirements

1. Chunking: by markdown sections (`##`), ~500 tokens max, 1 context
   line overlap. `doc_id+seq` unique.
2. `npm run rag:reindex`: re-embeds only docs whose `contenido_md`
   changed (hash). Embeddings via `EMBED_MODEL=nomic-embed-text`
   (768 dims — already installed in local Ollama).
3. Retrieval: `embedding <=> $q` top-k (default 5) filtered by `tipo`
   per the analysis; context assembly with citations
   `[doc.slug §chunk]`.
4. **Only docs with `estado='aprobado'`/`activa` enter the RAG** — a
   proposed rule is not indexed until approval (SPEC-09).

### Verified by

- `rag:reindex` idempotent; modified docs get re-embedded, the rest
  don't.
- Test query "product with recurring post-promo stockouts" returns
  the corresponding playbook chunk in top-3.

---

## SPEC-05 · `analista-quiebres` agent (LangGraph.js graph)

Graph in `agent/` (Node, `@langchain/langgraph` + PG checkpoint —
same pattern as `harness-langgraph`). Runs **batch**, not per-request.

### Graph

```
leer-quiebres → detectar-patrones → retrieve-contexto
  → narrar-recomendaciones → persistir → fin
```

| Node | Type | What it does |
|---|---|---|
| `leer-quiebres` | code | Pulls from mercadoraiz-db: active products, 90d stock series, sales, OOS alerts, supplier/lead-time, competitor prices |
| `detectar-patrones` | code | Computes per product: OOS rate, mean duration, recurrence (stockouts/30d), demand CV, price↔availability correlation, real vs agreed lead-time, traffic-light per `framework-quiebres` thresholds. Output: `candidatos[]` with numeric evidence |
| `retrieve-contexto` | code+RAG | For each candidate with severity ≥ amarillo: semantic query → relevant chunks (framework + applicable playbook) |
| `narrar-recomendaciones` | LLM | Per candidate: prompt = numeric data + cited chunks → contract JSON. Triage: `verde` candidates don't call the LLM (mercado-raiz SPEC-12 pattern). Timeout → template narrative |
| `persistir` | code | Validates JSON against schema (zod), inserts `corridas` + `recomendaciones`, links `reglas_aplicadas` |

### Recommendation contract (validated with zod)

```json
{
  "tipo": "quiebre_recurrente|riesgo_quiebre|quiebre_sistemico|precio_riesgo",
  "entidad_tipo": "producto|categoria|proveedor",
  "entidad_id": 123,
  "severidad": "amarillo|rojo|critico",
  "titulo": "Leche Entera 1L — biweekly post-promo stockout",
  "evidencia": [{"metrica":"tasa_oos_30d","valor":0.18}, ...],
  "accion": "Raise safety stock 15→25 u. and renegotiate lead time",
  "impacto_estimado": "OOS 18%→6% · ~$2,400/month recovered",
  "confianza": 0.72,
  "reglas_aplicadas": ["framework-quiebres#traffic-light", "regla:lead-time-proveedor-x"]
}
```

If the LLM returns invalid JSON after 1 retry → falls back to
template narrative and `metadata.llm=false`.

### Model — low-resource EC2 constraint

- **Default: `qwen3:4b`** (or `qwen2.5:3b` — already proven as a
  classifier in bridge-guard). Q4 ≈ 2.5GB, CPU inference viable
  (~10-15 tok/s on 4 vCPUs). Runs are batch → latency is not UX;
  narrating ~20 recommendations takes minutes, which is fine.
- `OLLAMA_MODEL` configurable: `qwen3:8b` may be used in local dev;
  the prompt and the contract are model-agnostic.
- `EMBED_MODEL=nomic-embed-text` (274MB, CPU OK).
- **No** uncensored/roleplay models or >8B on the default path.

### Requirements

1. Graph state and prompts live in `agent/`, documented
   (`EXPLICACION.md` harness-langgraph style).
2. `npm run agent` runs once; `--demo` with seed data.
3. Idempotency per `fecha_snapshot`: no duplicate recommendations if
   the input data didn't change (candidate hash).

### Verified by

- Demo run generates persisted recommendations with a valid contract.
- With Ollama down: run completes, template narratives,
  `llm_llamadas=0` metric.
- Re-running without new data → 0 new recommendations.

---

## SPEC-06 · Batch scheduler

### Requirements

1. `agent/scheduler.js`: configurable cron (`AGENT_CRON`, default
   `0 6 * * *` — after the nightly DWH sync) that triggers runs.
2. Single-run lock (PG advisory lock or a `corridas` row with
   `estado='running'` — only one at a time).
3. Every run logged with metrics (SPEC-10).
4. In dev: manual `npm run agent`; scheduler can be disabled via env.

### Verified by

- Two simultaneous schedulers don't produce duplicate runs.
- A failed run ends `estado='error'` with `metadata.error`.

---

## SPEC-07 · REST API

| Method | Endpoint | Response |
|---|---|---|
| GET | `/api/intel/quiebres/resumen` | KPIs: global OOS rate, count by severity, avg days-of-cover |
| GET | `/api/intel/quiebres/heatmap` | category × week matrix with OOS rate |
| GET | `/api/intel/quiebres/top?dias=30&limit=20` | products ordered by OOS rate + evidence |
| GET | `/api/intel/quiebres/proveedores` | OOS rate and real vs agreed lead-time per supplier |
| GET | `/api/intel/quiebres/correlacion-precio` | points {product, Δcompetitor_price, Δavailability} |
| GET | `/api/recomendaciones?tipo=&severidad=&desde=` | recommendations from the latest run (+ paginated history) |
| POST | `/api/recomendaciones/:id/feedback` | `{util: bool, comentario?}` — auth |
| GET | `/api/reglas?estado=` | rules (proposals visible to approver) |
| POST | `/api/reglas/:id/aprobar` \| `/rechazar` | authorized role; approving → triggers doc re-index |
| GET | `/api/corridas` | run history with metrics |

### Requirements

1. All under `/api/*`, JWT auth (SPEC-11), prepared statements.
2. No recommendations → `[]` and the UI shows EmptyState.
3. `POST` feedback/rules: zod validation + 422 response on invalid.

### Verified by

- Contract test per endpoint (existence + shape).
- Duplicate feedback from the same user → 409 or upsert (decide at
  implementation, documented).

---

## SPEC-08 · Dashboard UI — "Intelligence: Stockouts"

`/intel/quiebres` page in the front (React + `ui.jsx` kit).

### Sections

1. **Scorecard**: global OOS rate, red/critical products, 4-week
   trend, estimated sales at risk.
2. **Heatmap** category × week (OOS rate, green→red scale).
3. **Top-20 table** of products with highest OOS: numeric evidence,
   stock sparkline, severity badge.
4. **Suppliers**: real vs agreed lead-time + stockout rate.
5. **Price-availability correlation**: scatter Δcompetitor price vs
   days out of stock.
6. **LLM recommendations panel** (right side or bottom): cards with
   `titulo`, severity, `narrativa_md`, expandable `evidencia`,
   `accion`, `impacto_estimado`, confidence, and feedback buttons
   👍/👎 (+ optional comment). "Generated without LLM" badge when
   `metadata.llm=false`.

### Requirements

- MetaBuilder UI rules (fallbacks, EmptyState, disabled until
  changes, lucide-react, neutral palette + 1 accent).
- Basic responsive; no external state libraries (`lib/api.js` +
  `useState`/`useReducer`).

### Verified by

- Playwright: page loads with data, EmptyState without data, feedback
  POST works, evidence expands/collapses.

---

## SPEC-09 · Learning: feedback + versioned rules

"Learns new rules" = **human-in-the-loop cycle**, not
self-modification:

1. **Feedback** (`recomendacion_feedback`): useful/not useful per
   recommendation + comment. Feeds metrics and the golden dataset.
2. **Proposed rules**: the agent or a human can propose a rule
   (`origen='sugerida'` with `evidencia` — e.g. "supplier X stockouts
   concentrate on Mondays"). It stays `estado='propuesta'`.
3. **Approval**: authorized role approves/rejects via API (same HITL
   pattern as PO >$50k). `aprobada` → materializes as
   `knowledge_docs tipo='regla'` → `rag:reindex` → enters the LLM
   context on the next run.
4. **Versioning**: editing a rule creates `version+1`, never edits
   in place; `deprecada` leaves the index.
5. Nothing enters the RAG without human approval — confidentiality
   guarantee, and ensures the "expert" only learns reviewed rules.

### Verified by

- Full flow: propose → approve → doc indexed → next run cites the
  rule in `reglas_aplicadas`.
- Proposed/rejected rule does not appear in retrieval.

---

## SPEC-10 · Eval, metrics and observability

### Requirements

1. **Golden dataset** (`agent/eval/golden.jsonl`): synthetic input
   cases → expected recommendation (severity, type, action).
   `npm run eval` runs the graph against the dataset and reports
   per-field accuracy (bridge-guard `npm run eval` pattern;
   non-deterministic → not a CI gate).
2. **Per-run metrics** in `corridas.metadata`: tokens in/out, ms per
   node, `llm_evitadas` (triage), valid-JSON rate, `llm=false`
   fallbacks.
3. `GET /metrics` (or `/api/metrics`) harness-langgraph style.
4. **Acceptance rate**: % of recommendations with `util=true` —
   system KPI (target >60%).
5. Structured logging without secrets or clear-text sensitive data.

### Verified by

- `npm run eval` reports scores; `/metrics` returns JSON.

---

## SPEC-11 · Security and auth

### Requirements

1. **Auth**: reuse the bridge-guard pattern — JWT + rotating refresh
   against `usuarios`/`refresh_tokens` in `mercadoraiz-db` (same
   users/roles of the ecosystem; the `APROBADOR` role
   acts as the rules approver — a dedicated `APROBADOR_REGLAS` would
   require a `usuarios` CHECK-constraint change in mercado-raiz
   (cross-repo); SPEC-09/11 leave it optional, so it is documented,
   not created).
2. Prepared statements always; zod validation on POSTs.
3. `JWT_SECRET` and sensitive config only in `.env`.
4. Rate limit on write endpoints (feedback/approvals).
5. No trackers or third-party scripts (offline-first).

### Verified by

- 401 without token; 403 insufficient role on approvals.
- Rate limit triggers 429 after N POSTs.

---

## SPEC-12 · Deploy and operations

### Dev

- Requires `podman start mercadoraiz-db` + `ollama serve`.
- `docker-compose.yml` only if it adds a service of its own (today:
  none — PG and Ollama are shared/external).
- `npm run initdb` creates DB `retail_intel` + schema + seed.

### Prod — low-resource EC2 (project goal)

- **Target: `t3.large`/`t3.xlarge` CPU-only** (2-4 vCPU, 8-16GB RAM).
  The batch design makes latency irrelevant: CPU Ollama + a 3-4B Q4
  model run acceptably for nightly runs.
- Multi-stage Dockerfile (bridge-guard pattern): build `dist/` →
  `node server/index.js` serves API + front; non-root user.
- Ollama: `ollama/ollama` CPU container on the same host (compose or
  systemd) with the 2 models pulled (`OLLAMA_MODEL` +
  `nomic-embed-text`).
- PG: can remain the `mercadoraiz-db` container (same host or
  internal network) or a small RDS — a deploy decision, not a code
  one: everything goes through env vars.
- TLS/reverse proxy: infrastructure responsibility (same criterion as
  bridge-guard).

### Verified by

- Image builds and runs standalone with env vars.
- Full CPU-only batch run documented with real timings.

---

## Prioritized backlog (work path)

> P0 = minimum visible MVP · P1 = complete agent · P2 = learning ·
> P3 = scale. Each item = one atomic task = one PR.

| Order | Task | SPEC | P | Depends on |
|---|---|---|---|---|
| 1 | Repo skeleton + AGENTS.md + tooling ✅ | SPEC-01 | P0 | — |
| 2 | `initdb` + schema + pgvector + RO user ✅ | SPEC-02 | P0 | 1 |
| 3 | RO client mercadoraiz-db + DWH client (real/mock) ✅ | SPEC-03 | P0 | 2 |
| 4 | Ollama client (generate/embed, timeout, fallback) ✅ | SPEC-03 | P0 | 2 |
| 5 | Knowledge docs v1 (seed) ✅ | SPEC-04 | P0 | 2 |
| 6 | `rag:reindex` + retrieval with filters ✅ | SPEC-04 | P0 | 4,5 |
| 7 | Graph: leer-quiebres + detectar-patrones ✅ | SPEC-05 | P0 | 3 |
| 8 | Graph: retrieve + narrate + persist (zod contract) ✅ | SPEC-05 | P0 | 6,7 |
| 9 | `npm run agent` + persisted runs + idempotency ✅ | SPEC-05/06 | P0 | 8 |
| 10 | Read endpoints (stockouts + recommendations) ✅ | SPEC-07 | P0 | 9 |
| 11 | JWT auth reusing mercadoraiz-db users ✅ | SPEC-11 | P0 | 3 |
| 12 | Stockouts dashboard UI (scorecard/heatmap/top/suppliers) ✅ | SPEC-08 | P0 | 10 |
| 13 | Recommendations panel + evidence + no-LLM badge ✅ | SPEC-08 | P0 | 12 |
| 14 | Scheduler + single-run lock ✅ | SPEC-06 | P1 | 9 |
| 15 | Feedback UI + endpoint ✅ | SPEC-07/09 | P1 | 11,13 |
| 16 | Versioned rules + approval + re-index ✅ | SPEC-09 | P1 | 6,11 |
| 17 | Run metrics + `/metrics` ✅ | SPEC-10 | P1 | 9 |
| 18 | Golden dataset + `npm run eval` ✅ | SPEC-10 | P1 | 8 |
| 19 | Approver role (APROBADOR) + approval UX ✅ | SPEC-09/11 | P1 | 16 |
| 20 | Multi-stage Dockerfile + EC2 compose (app+ollama) ✅ | SPEC-12 | P2 | 1 |
| 21 | Competitive pricing dashboard (2nd agent or same graph parameterized) ✅ | SPEC-04/05 | P2 | all P0-P1 |
| 22 | Real retail-radar DWH integration (remove mock) ✅ | SPEC-03 | P2 | 3 |
| 23 | Trends/alerts/executive dashboards ✅ | SPEC-08 | P3 | 21,22 |
| 24 | External gateway via bridge-guard (non-ROJAS queries) ✅ | — | P3 | — |
| 25 | Re-evaluate fine-tuning with accumulated feedback ✅ | — | P3 | 15,18 |

---

## Out of scope (explicit)

- Chat/conversational interface for the end user.
- Writes to `mercadoraiz-db` or the retail-radar DB (strict RO).
- Fine-tuning / QLoRA / model training.
- Scraping (retail-radar handles that); mercado-raiz repo stays
  untouched.
- GPU dependency in production.
- Multi-tenancy / SaaS.

## Open questions (resolve before implementing the affected spec)

- ~~**Q1** New `APROBADOR_REGLAS` role or reuse an existing
  mercado-raiz role (admin/manager)?~~ **Resolved**: the shared
  `APROBADOR` role (mercadoraiz `usuarios`) gates rule transitions;
  a dedicated `APROBADOR_REGLAS` would need a CHECK change in
  mercado-raiz — documented, not created.
- ~~**Q2** Does `retail_intel` live in the same `mercadoraiz-db`
  container?~~ **Resolved**: same container, implemented in SPEC-02 —
  `initdb` creates `retail_intel` + `retail_intel_test` there.
- ~~**Q3** Is the pricing agent (task 21) a separate graph or the same
  graph parameterized by `agente`?~~ **Resolved** (task 21): same
  pipeline parameterized by profile — `agent/perfiles.js` maps
  `quiebres|precios` → `{agente, leer, detectar}` node sets injected
  into `ejecutarQuiebres`; `corridas.agente` + `candidate_hash`
  isolate runs; shared helpers live in `agent/lib/demanda.js`.
- **Q4** Final repo name? Placeholder: `retail-intel`.
