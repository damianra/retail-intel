# SPEC — RETAIL-INTEL

> Estado: **borrador para revisión**. Cada SPEC es revisable de forma
> independiente; marcar con ✔/✘ o comentarios y se ajusta antes de
> empezar a codear. Las tareas de implementación derivan de estos
> SPECs (ver § Backlog priorizado al final).

Documentos relacionados: `TASKS.md` (lista de tareas resumida),
`mercado-raiz/SPEC.md` (SPECs 21/22/26/27/32 — datos de competencia y
demanda), `bridge-guard/README.md` (patrón LLM local + gateways).

---

## 0. Visión y contexto

**retail-intel** es el cerebro analítico del ecosistema retail de
Damian: lee los datos operativos de mercado-raiz y los precios de
competencia de retail-radar, detecta patrones de forma
**determinística** (SQL + estadística), y usa un **LLM local chico**
solo para narrar recomendaciones accionables que se muestran en
dashboards por área de negocio.

No es un chatbot ni un agente conversacional. Es un **pipeline batch
de analista de datos**: corre programado, persiste sus salidas, y el
usuario las consulta en dashboards. "Aprende" mediante reglas de
negocio versionadas que un humano aprueba, no por auto-modificación.

```
┌──────────────┐        ┌──────────────────┐        ┌─────────────┐
│ retail-radar │  DWH   │  mercado-raiz     │        │  Ollama     │
│ (competencia)│───────▶│  mercadoraiz-db   │        │  (local)    │
└──────────────┘        └────────┬─────────┘        └──────┬──────┘
                                 │ RO pool                 │
                                 ▼                         │
                        ┌─────────────────┐   narración    │
                        │  retail-intel   │◀───────────────┘
                        │  agente batch   │   embeddings
                        │  + dashboards   │◀───────────────┘
                        └────────┬────────┘
                                 │ RW
                                 ▼
                        ┌─────────────────┐
                        │  retail_intel   │  pgvector
                        │  (mismo cont.)  │  recomendaciones
                        └─────────────────┘  reglas + feedback
```

**Principio rector** (heredado de bridge-guard): *todo número que ve
el usuario lo computa código; el LLM solo narra y clasifica — nunca
aritmética ni reglas de negocio*.

---

## Decisiones tomadas (no requieren revisión salvo objeción)

| # | Decisión | Valor |
|---|---|---|
| D1 | Repo | `retail-intel`, hermano de mercado-raiz/bridge-guard; pensado para acoplar las apps más adelante |
| D2 | Stack | React+Vite+Tailwind, Node+Express MVC, PostgreSQL — convenciones MetaBuilder |
| D3 | Datos competencia | DWH de retail-radar alcanzable por red; dev puede usar mock CSV (patrón `competencia-dwh.js`) |
| D4 | Especialización | RAG + reglas versionadas + prompts de dominio. **Sin fine-tuning** hasta tener dataset propio |
| D5 | Vector store | `pgvector` en el Postgres existente |
| D6 | LLM | **chico, CPU-friendly** — pensado para EC2 de pocos recursos (ver SPEC-05 §Modelo) |
| D7 | UX | Dashboards, no chat |
| D8 | Despliegue | 100% offline fases 1-3; bridge-guard = gateway externo futuro |

---

## SPEC-01 · Esqueleto y stack

### Requisitos

1. Estructura MetaBuilder estándar: `src/` (React), `server/`
   (Express MVC: routes → controllers → models), `server/schema.sql`
   idempotente, `server/seed*.js`, `.env` / `.env.example`.
2. `src/components/ui.jsx` copiado del skeleton (Section, Card,
   EmptyState, ErrorState, FormShell…) — mismas reglas de UI que
   mercado-raiz (botones disabled hasta cambios, fallbacks, no URLs
   vacías, lucide-react, paleta neutra + 1 acento).
3. Comandos npm: `dev` (5173), `api`/`dev:api` (4000), `build`,
   `vitest run`, `test:e2e`, `seed`, `agent` (corre el grafo una vez),
   `rag:reindex`.
4. `.env.example` declara: `DATABASE_URL_INTEL`, `DATABASE_URL_RAIZ`
   (RO), `COMPETENCIA_DWH_URL` (opcional → mock), `OLLAMA_URL`,
   `OLLAMA_MODEL`, `OLLAMA_TIMEOUT_MS`, `EMBED_MODEL`, `JWT_SECRET`,
   `PORT`, `CORS_ORIGIN`.
5. AGENTS.md propio con las mismas reglas de workflow (SPEC → rama →
   PR semántico → review → merge).

### Verificado por

- `npm run build` + `npm run dev` + `npm run api` levantan.
- `npx vitest run` verde con tests de smoke del skeleton.

---

## SPEC-02 · Modelo de datos (`retail_intel`)

DB nueva `retail_intel` en el contenedor `mercadoraiz-db` (mismo
patrón que bridge-guard con su DB `bridgeguard`). Extensión
`pgvector` habilitada.

### Tablas

| Tabla | Propósito | Columnas clave |
|---|---|---|
| `knowledge_docs` | Documentos de dominio versionados | `id, slug UNIQUE, titulo, tipo ('framework'\|'playbook'\|'criterio'\|'regla'), contenido_md, version INT, estado ('borrador'\|'aprobado'\|'rechazado'), aprobado_por, created_at, updated_at` |
| `knowledge_chunks` | Chunks + embeddings | `id, doc_id→knowledge_docs, seq, texto, embedding vector(768)` |
| `corridas` | Una ejecución del agente | `id, agente, inicio, fin, estado, items_analizados, recomendaciones_generadas, llm_llamadas, tokens_in, tokens_out, ms_total, metadata JSONB` |
| `recomendaciones` | Salida persistida del agente | `id, corrida_id→corridas, tipo, entidad_tipo ('producto'\|'categoria'\|'proveedor'), entidad_id, severidad ('verde'\|'amarillo'\|'rojo'\|'critico'), titulo, evidencia JSONB, accion, impacto_estimado, confianza NUMERIC(3,2), reglas_aplicadas JSONB, narrativa_md, created_at` |
| `recomendacion_feedback` | Evaluación humana | `id, recomendacion_id, util BOOL, comentario, usuario_id, created_at` |
| `reglas_negocio` | Reglas aprendidas, HITL | `id, slug, descripcion, formula TEXT, origen ('manual'\|'sugerida'), estado ('propuesta'\|'aprobada'\|'rechazada'\|'activa'\|'deprecada'), version, propuesta_por, aprobada_por, evidencia JSONB, created_at, updated_at` |

### Requisitos

1. `schema.sql` idempotente; `CREATE EXTENSION IF NOT EXISTS vector`.
2. Índices: `ivfflat`/`hnsw` sobre `knowledge_chunks.embedding`;
   `recomendaciones(entidad_tipo, entidad_id, created_at)`;
   `recomendaciones(corrida_id)`; `reglas_negocio(estado)`.
3. FKs a `usuarios` de `mercadoraiz-db` **no** se crean (cross-DB no
   permitido) — `usuario_id`/`aprobado_por` guardan el id sin FK y el
   backend resuelve el nombre por el pool RO.
4. Seed: los docs de knowledge v1 (SPEC-04) como `knowledge_docs`
   `estado='aprobado'`, `origen='manual'`.

### Verificado por

- `npm run seed` sobre DB vacía deja docs + chunks indexados.
- Migración idempotente (correr 2× no falla ni duplica).

---

## SPEC-03 · Clientes de datos externos

### Requisitos

1. **Pool RO a `mercadoraiz-db`**: lee `productos`, `ventas`,
   `historial_stock`, `alertas`, `lotes`, `proveedores`,
   `producto_proveedor`, `precios_competencia`, `precios_historial`.
   Usuario PG de solo lectura dedicado (`retail_intel_ro`).
2. **Cliente DWH competencia**: mismo contrato que
   `mercado-raiz/server/integrations/competencia-dwh.js`
   (`{fecha_snapshot, items:[{ean, cadena, sku_cadena, precio,
   precio_lista}]}`). Sin `COMPETENCIA_DWH_URL` → mock desde CSV
   (mismo archivo/contrato que usa mercado-raiz).
3. **Cliente Ollama compartido**: `generate(model, prompt, opts)` y
   `embed(model, textos[])` con `OLLAMA_TIMEOUT_MS`, retry ×1, y
   **fallback determinístico** — si Ollama no responde, la corrida
   persiste las recomendaciones con narrativa template-based
   (`narrativa_md` generada por plantilla, marcada `metadata.llm=false`).
4. Nunca queries interpoladas — siempre prepared statements.

### Verificado por

- Tests con pools stubbed; test de contrato del mock DWH;
- test: Ollama caído → corrida completa con narrativa template +
  `llm_llamadas=0`.

---

## SPEC-04 · Knowledge base (RAG)

### Docs v1 (seed — adaptar los contenidos, no copiarlos de otro lado)

| slug | tipo | Contenido |
|---|---|---|
| `framework-quiebres` | framework | Tasas OOS, safety stock, reorder point, semáforo de severidad, RCA — **con los umbrales reales de mercado-raiz** |
| `playbooks-quiebres` | playbook | Top-seller recurrente, promo no planificada, quiebre sistémico por categoría/proveedor |
| `pricing-competencia` | framework | IPR, elasticidad estimada, impacto precio→demanda→quiebre, señales de alerta |
| `criterios-evaluacion` | criterio | Rúbrica de calidad de recomendación (relevancia/accionable/datos/impacto/prioridad, 0-10 c/u) |
| `reglas-negocio-base` | regla | Umbral OC >$50k → aprobación, FEFO, DEAD_STOCK, SOBRE_MAX, lead-times por proveedor |

### Requisitos

1. Chunking: por secciones markdown (`##`), ~500 tokens máx,
   solape 1 línea de contexto. `doc_id+seq` único.
2. `npm run rag:reindex`: re-embebe solo docs cuyo `contenido_md`
   cambió (hash). Embeddings via `EMBED_MODEL=nomic-embed-text`
   (768 dims — ya instalado en Ollama local).
3. Retrieval: `embedding <=> $q` top-k (default 5) filtrado por
   `tipo` según el análisis; armado de contexto con citas
   `[doc.slug §chunk]`.
4. **Solo docs `estado='aprobado'`/`activa` entran al RAG** — una
   regla propuesta no se indexa hasta aprobación (SPEC-09).

### Verificado por

- `rag:reindex` idempotente; docs modificados se re-embeben, los
  demás no.
- Query de prueba "producto con quiebres recurrentes post-promo"
  retorna el chunk del playbook correspondiente en top-3.

---

## SPEC-05 · Agente `analista-quiebres` (grafo LangGraph.js)

Grafo en `agent/` (Node, `@langchain/langgraph` + checkpoint PG —
mismo patrón que `harness-langgraph`). Corre **batch**, no por
request.

### Grafo

```
leer-quiebres → detectar-patrones → retrieve-contexto
  → narrar-recomendaciones → persistir → fin
```

| Nodo | Tipo | Qué hace |
|---|---|---|
| `leer-quiebres` | código | Trae de mercadoraiz-db: productos activos, serie de stock 90d, ventas, alertas OOS, proveedor/lead-time, precios competencia |
| `detectar-patrones` | código | Computa por producto: tasa OOS, duración media, recurrencia (quiebres/30d), CV de demanda, correlación precio↔disponibilidad, lead-time real vs pactado, semáforo por umbrales de `framework-quiebres`. Salida: `candidatos[]` con evidencia numérica |
| `retrieve-contexto` | código+RAG | Por cada candidato severidad ≥ amarillo: query semántica → chunks relevantes (framework + playbook aplicable) |
| `narrar-recomendaciones` | LLM | Por candidato: prompt = datos numéricos + chunks citados → JSON del contrato. Triage: candidatos `verde` no llaman al LLM (patrón SPEC-12 de mercado-raiz). Timeout → narrativa template |
| `persistir` | código | Valida JSON contra schema (zod), inserta `corridas` + `recomendaciones`, linkea `reglas_aplicadas` |

### Contrato de recomendación (validado con zod)

```json
{
  "tipo": "quiebre_recurrente|riesgo_quiebre|quiebre_sistemico|precio_riesgo",
  "entidad_tipo": "producto|categoria|proveedor",
  "entidad_id": 123,
  "severidad": "amarillo|rojo|critico",
  "titulo": "Leche Entera 1L — quiebre quincenal post-promo",
  "evidencia": [{"metrica":"tasa_oos_30d","valor":0.18}, ...],
  "accion": "Aumentar safety stock 15→25 u. y renegociar lead time",
  "impacto_estimado": "OOS 18%→6% · ~$2.400/mes recuperados",
  "confianza": 0.72,
  "reglas_aplicadas": ["framework-quiebres#semáforo", "regla:lead-time-proveedor-x"]
}
```

Si el LLM devuelve JSON inválido tras 1 retry → cae a narrativa
template y `metadata.llm=false`.

### Modelo — restricción EC2 pocos recursos

- **Default: `qwen3:4b`** (o `qwen2.5:3b` — ya probado como
  clasificador en bridge-guard). Q4 ≈ 2.5GB, inferencia CPU viable
  (~10-15 tok/s en 4 vCPUs). Las corridas son batch → la latencia no
  es UX, un narrado de ~20 recomendaciones tarda minutos, no importa.
- `OLLAMA_MODEL` configurable: en dev local puede usarse `qwen3:8b`;
  el prompt y el contrato son agnósticos al modelo.
- `EMBED_MODEL=nomic-embed-text` (274MB, CPU OK).
- **No** modelos uncensored/roleplay ni >8B en el camino default.

### Requisitos

1. El estado del grafo y los prompts viven en `agent/` documentado
   (`EXPLICACION.md` estilo harness-langgraph).
2. `npm run agent` corre una vez; `--demo` con datos seed.
3. Idempotencia por `fecha_snapshot`: no duplica recomendaciones si
   los datos de entrada no cambiaron (hash de candidatos).

### Verificado por

- Corrida demo genera recomendaciones persistidas con contrato válido.
- Con Ollama caído: corrida completa, narrativas template, métrica
  `llm_llamadas=0`.
- Re-correr sin datos nuevos → 0 recomendaciones nuevas.

---

## SPEC-06 · Scheduler batch

### Requisitos

1. `agent/scheduler.js`: cron configurable (`AGENT_CRON`, default
  `0 6 * * *` — post-sync nocturno del DWH) que dispara corridas.
2. Lock de corrida única (advisory lock PG o fila en `corridas`
   `estado='running'` — una sola a la vez).
3. Registro de cada corrida con métricas (SPEC-10).
4. En dev: `npm run agent` manual; scheduler desactivable con env.

### Verificado por

- Dos schedulers simultáneos no generan corridas duplicadas.
- Corrida fallida queda `estado='error'` con `metadata.error`.

---

## SPEC-07 · API REST

| Método | Endpoint | Respuesta |
|---|---|---|
| GET | `/api/intel/quiebres/resumen` | KPIs: tasa OOS global, n por severidad, días-cobertura promedio |
| GET | `/api/intel/quiebres/heatmap` | matriz categoría × semana con tasa OOS |
| GET | `/api/intel/quiebres/top?dias=30&limit=20` | productos ordenados por tasa OOS + evidencia |
| GET | `/api/intel/quiebres/proveedores` | tasa OOS y lead-time real vs pactado por proveedor |
| GET | `/api/intel/quiebres/correlacion-precio` | puntos {producto, Δprecio_competencia, Δdisponibilidad} |
| GET | `/api/recomendaciones?tipo=&severidad=&desde=` | recomendaciones de la última corrida (+histórico paginado) |
| POST | `/api/recomendaciones/:id/feedback` | `{util: bool, comentario?}` — auth |
| GET | `/api/reglas?estado=` | reglas (propuestas visibles para aprobador) |
| POST | `/api/reglas/:id/aprobar` \| `/rechazar` | rol autorizado; aprobar → dispara re-index del doc |
| GET | `/api/corridas` | historial de corridas con métricas |

### Requisitos

1. Todas bajo `/api/*`, auth JWT (SPEC-11), prepared statements.
2. Sin recomendaciones → `[]` y la UI muestra EmptyState.
3. `POST` feedback/reglas: validación zod + respuesta 422 en inválido.

### Verificado por

- Test de contrato por endpoint (existencia + shape).
- Feedback duplicado del mismo usuario → 409 o upsert (decidir en
  implementación, documentado).

---

## SPEC-08 · Dashboard UI — "Inteligencia: Quiebres"

Página `/intel/quiebres` en el front (React + kit `ui.jsx`).

### Secciones

1. **Scorecard**: tasa OOS global, productos en rojo/crítico,
   tendencia 4 semanas, ventas estimadas en riesgo.
2. **Heatmap** categoría × semana (tasa OOS, escala verde→rojo).
3. **Tabla top-20** productos con mayor OOS: evidencia numérica,
   sparkline de stock, badge de severidad.
4. **Proveedores**: lead-time real vs pactado + tasa de quiebre.
5. **Correlación precio-disponibilidad**: scatter Δprecio competencia
   vs días sin stock.
6. **Panel de recomendaciones LLM** (derecha o abajo): cards con
   `titulo`, severidad, `narrativa_md`, evidencia expandible,
   `accion`, `impacto_estimado`, confianza, y botones de feedback
   👍/👎 (+comentario opcional). Badge "generado sin LLM" cuando
   `metadata.llm=false`.

### Requisitos

- Reglas de UI MetaBuilder (fallbacks, EmptyState, disabled hasta
  cambios, lucide-react, paleta neutra + 1 acento).
- Responsive básico; sin librerías de estado externas
  (`lib/api.js` + `useState`/`useReducer`).

### Verificado por

- Playwright: página carga con datos, EmptyState sin datos,
  feedback POST funciona, evidencia expande/colapsa.

---

## SPEC-09 · Aprendizaje: feedback + reglas versionadas

"Aprende nuevas reglas" = **ciclo humano-en-el-loop**, no
auto-modificación:

1. **Feedback** (`recomendacion_feedback`): útil/no útil por
   recomendación + comentario. Alimenta métricas y el golden dataset.
2. **Reglas propuestas**: el agente o un humano puede proponer una
   regla (`origen='sugerida'` con `evidencia` — ej. "los quiebres del
   proveedor X se concentran en lunes"). Queda `estado='propuesta'`.
3. **Aprobación**: rol autorizado aprueba/rechaza por API (mismo
   patrón HITL que OC >$50k). `aprobada` → se materializa como
   `knowledge_docs tipo='regla'` → `rag:reindex` → entra al contexto
   del LLM en la próxima corrida.
4. **Versionado**: editar una regla crea `version+1`, nunca edita
   in-place; `deprecada` sale del índice.
5. Nada entra al RAG sin aprobación humana — garantía de
   confidencialidad y de que el "experto" solo aprende reglas
   revisadas.

### Verificado por

- Flujo completo: proponer → aprobar → doc indexado → próxima corrida
  cita la regla en `reglas_aplicadas`.
- Regla propuesta/rechazada no aparece en retrieval.

---

## SPEC-10 · Eval, métricas y observabilidad

### Requisitos

1. **Golden dataset** (`agent/eval/golden.jsonl`): casos sintéticos
   de entrada → recomendación esperada (severidad, tipo, acción).
   `npm run eval` corre el grafo contra el dataset y reporta
   precisión por campo (patrón `npm run eval` de bridge-guard;
   no determinista → no es gate de CI).
2. **Métricas por corrida** en `corridas.metadata`: tokens in/out,
   ms por nodo, `llm_evitadas` (triage), tasa de JSON válido,
   `llm=false` fallbacks.
3. `GET /metrics` (o `/api/metrics`) estilo harness-langgraph.
4. **Tasa de aceptación**: % recomendaciones con `util=true` —
   KPI del sistema (objetivo >60%).
5. Log estructurado sin secretos ni datos sensibles en claro.

### Verificado por

- `npm run eval` reporta scores; `/metrics` responde JSON.

---

## SPEC-11 · Seguridad y auth

### Requisitos

1. **Auth**: reutilizar el patrón de bridge-guard — JWT + refresh
   rotativo contra `usuarios`/`refresh_tokens` de `mercadoraiz-db`
   (mismos usuarios/roles del ecosistema; rol nuevo opcional
   `ANALISTA`/`APROBADOR_REGLAS` documentado en seed).
2. Prepared statements siempre; validación zod en POSTs.
3. `JWT_SECRET` y config sensible solo en `.env`.
4. Rate limit en endpoints de escritura (feedback/aprobaciones).
5. Sin trackers ni scripts de terceros (offline-first).

### Verificado por

- 401 sin token; 403 rol insuficiente en aprobaciones.
- Rate limit dispara 429 tras N POSTs.

---

## SPEC-12 · Deploy y operación

### Dev

- Requiere `podman start mercadoraiz-db` + `ollama serve`.
- `docker-compose.yml` solo si agrega un servicio propio (hoy: ninguno
  — PG y Ollama son compartidos/externos).
- `npm run initdb` crea DB `retail_intel` + schema + seed.

### Prod — EC2 pocos recursos (objetivo del proyecto)

- **Target: `t3.large`/`t3.xlarge` CPU-only** (2-4 vCPU, 8-16GB RAM).
  El diseño batch hace la latencia irrelevante: Ollama CPU + modelo
  3-4B Q4 corren aceptable para corridas nocturnas.
- Dockerfile multi-stage (patrón bridge-guard): build `dist/` →
  `node server/index.js` sirve API + front; usuario no-root.
- Ollama: contenedor `ollama/ollama` CPU en el mismo host (compose o
  systemd) con los 2 modelos pulleados (`OLLAMA_MODEL` +
  `nomic-embed-text`).
- PG: puede seguir siendo el contenedor `mercadoraiz-db` (mismo host
  o red interna) o RDS pequeño — decisión de deploy, no de código:
  todo va por env vars.
- TLS/reverse proxy: responsabilidad de infra (mismo criterio que
  bridge-guard).

### Verificado por

- Imagen builda y corre standalone con env vars.
- Corrida batch completa en CPU-only documentada con timings reales.

---

## Backlog priorizado (ruta de trabajo)

> P0 = MVP mínimo visible · P1 = agente completo · P2 = aprendizaje ·
> P3 = escala. Cada ítem = una tarea atómica = un PR.

| Orden | Tarea | SPEC | P | Depende de |
|---|---|---|---|---|
| 1 | Esqueleto repo + AGENTS.md + tooling | SPEC-01 | P0 | — |
| 2 | `initdb` + schema + pgvector + usuario RO | SPEC-02 | P0 | 1 |
| 3 | Cliente RO mercadoraiz-db + cliente DWH (real/mock) | SPEC-03 | P0 | 2 |
| 4 | Cliente Ollama (generate/embed, timeout, fallback) | SPEC-03 | P0 | 2 |
| 5 | Knowledge docs v1 (seed) | SPEC-04 | P0 | 2 |
| 6 | `rag:reindex` + retrieval con filtros | SPEC-04 | P0 | 4,5 |
| 7 | Grafo: leer-quiebres + detectar-patrones | SPEC-05 | P0 | 3 |
| 8 | Grafo: retrieve + narrar + persistir (contrato zod) | SPEC-05 | P0 | 6,7 |
| 9 | `npm run agent` + corridas persistidas + idempotencia | SPEC-05/06 | P0 | 8 |
| 10 | Endpoints lectura (quiebres + recomendaciones) | SPEC-07 | P0 | 9 |
| 11 | Auth JWT reutilizando usuarios de mercadoraiz-db | SPEC-11 | P0 | 3 |
| 12 | UI dashboard quiebres (scorecard/heatmap/top/proveedores) | SPEC-08 | P0 | 10 |
| 13 | Panel recomendaciones + evidencia + badge sin-LLM | SPEC-08 | P0 | 12 |
| 14 | Scheduler + lock de corrida única | SPEC-06 | P1 | 9 |
| 15 | Feedback UI + endpoint | SPEC-07/09 | P1 | 11,13 |
| 16 | Reglas versionadas + aprobación + re-index | SPEC-09 | P1 | 6,11 |
| 17 | Métricas de corrida + `/metrics` | SPEC-10 | P1 | 9 |
| 18 | Golden dataset + `npm run eval` | SPEC-10 | P1 | 8 |
| 19 | Rol `APROBADOR_REGLAS` + UX de aprobación | SPEC-09/11 | P1 | 16 |
| 20 | Dockerfile multi-stage + compose EC2 (app+ollama) | SPEC-12 | P2 | 1 |
| 21 | Dashboard pricing competitivo (2º agente o mismo grafo parametrizado) | SPEC-04/05 | P2 | todo P0-P1 |
| 22 | Integración DWH real retail-radar (sacar mock) | SPEC-03 | P2 | 3 |
| 23 | Dashboards tendencias/alertas/ejecutivo | SPEC-08 | P3 | 21,22 |
| 24 | Gateway externo vía bridge-guard (consultas no-ROJAS) | — | P3 | — |
| 25 | Re-evaluar fine-tuning con feedback acumulado | — | P3 | 15,18 |

---

## Fuera de scope (explícito)

- Chat/conversacional con el usuario final.
- Escritura en `mercadoraiz-db` o en la DB de retail-radar (RO estricto).
- Fine-tuning / QLoRA / entrenamiento de modelos.
- Scraping (lo hace retail-radar); repo mercado-raiz queda intacto.
- GPU-dependencia en producción.
- Multi-tenancy / SaaS.

## Preguntas abiertas (resolver antes de implementar el spec afectado)

- **Q1** ¿Rol nuevo `APROBADOR_REGLAS` o reusar un rol existente de
  mercado-raiz (admin/manager)? → afecta SPEC-11 y seed.
- **Q2** ¿`retail_intel` vive en el mismo contenedor `mercadoraiz-db`
  (como hizo bridge-guard) o contenedor propio? Default: mismo
  contenedor — confirmar.
- **Q3** ¿El agente de pricing (tarea 21) es un grafo aparte o el
  mismo grafo parametrizado por `agente`? Default: mismo grafo,
  conjunto de nodos por perfil.
- **Q4** ¿Nombre definitivo del repo? Placeholder: `retail-intel`.
