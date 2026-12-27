# retail-intel — Lista de tareas del proyecto

Agente de inteligencia retail con RAG + dashboards, como repo hermano de
mercado-raiz / bridge-guard / retail-radar. Diseñado para **acoplar todas
las aplicaciones más adelante** — por eso conviene que los contratos de
datos y la API queden limpios desde el día uno.

## Decisiones tomadas (contexto)

- **Ubicación**: repo nuevo `retail-intel`, mismo stack MetaBuilder
  (React + Vite + Tailwind, Node + Express MVC, PostgreSQL). Más
  adelante se acopla con las otras apps — diseñar la API pensando en eso.
- **Datos competencia**: el DWH de retail-radar es alcanzable por red.
  En dev se trabaja con la conexión real o con los mocks/CSV que ya usa
  mercado-raiz (`COMPETENCIA_DWH_URL` → `data/articles_sample.csv`).
- **Modelo experto**: RAG + reglas versionadas + prompts de dominio.
  Sin fine-tuning por ahora (no hay dataset de decisiones reales).
  Se re-evalúa cuando el feedback acumulado genere datos propios.
- **Vector store**: `pgvector` en el Postgres existente
  (contenedor `mercadoraiz-db`, :5432). Cero servicios nuevos.
- **LLM local**: Ollama ya corre (`:11434`). Modelos disponibles:
  `qwen2.5:3b` (clasificación/triage — probado en bridge-guard),
  `qwen3:8b` (narrativa — usado por harness-langgraph),
  `qwen3:30b-a3b` (batch pesado, offload CPU+RAM),
  `nomic-embed-text` (embeddings del RAG).
- **GPU**: RTX 3060 Ti 8GB → techo realista 8B Q4 en vivo;
  30B-A3B solo para corridas batch/offline.
- **Filosofía LLM** (heredada de bridge-guard/harness): el pipeline
  computa todo determinísticamente; el LLM **narra** recomendaciones,
  nunca razona números.
- **UX**: dashboards, no chat. Cada dashboard = una vista de analista +
  sección de recomendaciones evaluadas por el LLM.
- **Confidencialidad**: 100% offline en fases 1-3. bridge-guard es el
  gateway futuro para complementar con LLM externo.

## Aprendizajes que corrigen el plan original (Qwen)

- No FastAPI/Chroma/Llama nuevo: el ecosistema ya es Node + PG + Ollama.
- "Extraer partes del modelo" no es viable → la especialización es
  contexto (RAG + reglas), no poda de pesos.
- Modelos uncensored (DarkIdol/Stheno) están tuneados para roleplay —
  para analítica rinden mejor instructs normales (qwen/llama).
- mercado-raiz ya tiene: agente LangGraph funcional, tablas
  `precios_competencia`/`precios_historial`, sync con el DWH
  (`competencia-dwh.js`), alertas, FEFO, roles y scorecard.
- Los specs que Qwen "generó" en /tmp nunca se persistieron — este
  documento los reemplaza como artefacto real.

---

## Fase 0 — Fundaciones

- [ ] **T0.1** Definir nombre definitivo del repo y crear el esqueleto
  con las convenciones MetaBuilder (`AGENTS.md`, `ui.jsx`, MVC,
  `schema.sql` idempotente, seed, `.env.example`, comandos npm estándar).
- [ ] **T0.2** Escribir `SPEC.md` inicial: alcance, arquitectura del
  grafo, contratos de datos consumidos (mercadoraiz-db + DWH), modelo
  de recomendación, reglas de aprendizaje.
- [ ] **T0.3** DB `retail_intel` en el contenedor postgres existente +
  extensión `pgvector`. Schema: `knowledge_docs`, `knowledge_chunks`
  (embedding vector(768)), `recomendaciones`, `recomendacion_feedback`,
  `reglas_negocio` (versionadas, con aprobación).
- [ ] **T0.4** Cliente de datos de negocio: pool RO a `mercadoraiz-db`
  (productos, ventas, historial_stock, alertas, lotes, proveedores,
  precios_competencia) + cliente del DWH retail-radar reutilizando el
  patrón de `competencia-dwh.js` (URL real o mock CSV).
- [ ] **T0.5** Cliente Ollama compartido (generate + embeddings) con
  timeouts y fallback determinístico — mismo patrón que bridge-guard.

## Fase 1 — Knowledge base (RAG)

- [ ] **T1.1** Redactar docs de dominio v1 (en `knowledge/` o seeds):
  framework de quiebres, playbooks de decisión, impacto de pricing
  competitivo — **adaptados a las reglas reales**: umbral $50k de
  aprobación, FEFO/lotes, semáforo, guard anti-recompra (DEAD_STOCK,
  SOBRE_MAX), lead times por proveedor.
- [ ] **T1.2** Pipeline de ingestión: chunking + `nomic-embed-text` →
  `knowledge_chunks` (pgvector). Comando `npm run rag:reindex`
  idempotente.
- [ ] **T1.3** Retrieval: top-k por similitud + filtro por tipo de
  análisis; contexto ensamblado para el prompt del narrador.

## Fase 2 — Agente analista de quiebres (MVP)

- [ ] **T2.1** Grafo LangGraph `analista-quiebres` (Node, en
  `harness/` o `src/agent/`): `leer-quiebres` → `detectar-patrones`
  (determinístico: tasa OOS, CV demanda, correlación precio-
  disponibilidad, lead-time real vs pactado) → `retrieve-contexto`
  (RAG) → `narrar-recomendaciones` (LLM) → `persistir`. Checkpoints
  en PG como harness-langgraph.
- [ ] **T2.2** Contrato de recomendación: `{producto_id, severidad,
  evidencia[], accion, impacto_estimado, confianza, reglas_aplicadas[]}`
  persistido en `recomendaciones` con timestamp de la corrida.
- [ ] **T2.3** Runner batch programado (scheduler tipo retail-radar) —
  el dashboard lee resultados persistidos; el LLM no corre en request.
- [ ] **T2.4** Endpoints MVC: `GET /api/intel/quiebres` (datos del
  dashboard) + `GET /api/intel/recomendaciones` (última corrida).
- [ ] **T2.5** UI "Inteligencia — Quiebres": heatmap OOS por
  categoría×semana, top-20 productos con tasa de quiebre, correlación
  precio-disponibilidad, performance por proveedor, panel de
  recomendaciones LLM con evidencia expandible.

## Fase 3 — Aprendizaje de reglas

- [ ] **T3.1** Feedback por recomendación (útil / no útil + comentario)
  → `recomendacion_feedback`; métrica de tasa de aceptación.
- [ ] **T3.2** `reglas_negocio` versionadas con aprobación humana
  (mismo patrón HITL que OC >$50k): una regla nueva no entra al RAG
  hasta aprobarse → re-index.
- [ ] **T3.3** Golden dataset + `npm run eval` (patrón bridge-guard):
  score de calidad de recomendaciones contra casos esperados.
- [ ] **T3.4** Métricas del agente: tokens, latencia por nodo,
  `llm_evitadas`, tasa de aceptación — endpoint `/metrics` como
  harness-langgraph.

## Fase 4 — Escala y acoplamiento

- [ ] **T4.1** Segundo dashboard: pricing competitivo (cruce
  retail-radar × catálogo propio) sobre el mismo grafo/RAG.
- [ ] **T4.2** Integración real con retail-radar: reemplazar mocks por
  el DWH alcanzable por red (o réplica a `retail_intel`).
- [ ] **T4.3** Dashboards adicionales: tendencias/assortment, alertas
  inteligentes, ejecutivo.
- [ ] **T4.4** Empaquetado podman (Dockerfile multi-stage como
  bridge-guard) + decisión de deploy EC2: CPU-only vs g4dn (T4 16GB).
- [ ] **T4.5** Gateway externo vía bridge-guard: consultas no-ROJAS
  enriquecidas con LLM cloud (obfuscado ya resuelto).
- [ ] **T4.6** Re-evaluar fine-tuning/QLoRA solo si el feedback
  acumulado produce dataset propio suficiente.

---

## Notas para Devin (handoff)

- Respetar el workflow de los repos hermanos: SPEC primero → rama por
  tarea → commit semántico → PR → review → merge. Un PR por tarea.
- Reusar código real de los repos vecinos antes que escribir nuevo:
  `harness-langgraph/` (grafo, checkpoints, métricas, Ollama client),
  `bridge-guard` (timeouts/fallbacks LLM, pools PG multi-DB, auth JWT),
  `mercado-raiz` (ui.jsx, MVC, schema patterns, competencia-dwh.js).
- Todo número que vea el usuario lo computa SQL/código; el LLM solo
  narra y clasifica — nunca le delegar aritmética ni reglas de negocio.
