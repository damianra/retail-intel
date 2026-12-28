# Validation report — PR #7 `spec-05-grafo-quiebres`

Subagent functional validation of `agent/nodes/leer-quiebres.js`,
`agent/nodes/detectar-patrones.js`, `agent/lib/stock-serie.js`
(backlog item 7, SPEC-05 nodes 1–2).

## Commands run

| Command | Result |
|---|---|
| `npx vitest run` | **12 files / 63 tests, all green** (incl. the 2 new files, 12 new tests) |
| `node --env-file=.env` → `leerQuiebres()` + `detectarPatrones(datos)` | 1471 productos, `hoy=2026-12-28` (DB CURRENT_DATE), detect in 46 ms |
| Raw SQL recompute for producto 973 | exact match (see below) |
| mercado-raiz `estadisticaDemanda(id, 90)` on the same mercadoraiz-db | exact match on all 7 sampled products |
| `gh pr diff 7` | SPEC.md 1-line ✅ mark + 4 new files only; no `Math.random`/`Date.now` |

## Per-criterion

### 1. Tests — PASS
`npx vitest run` → 63/63. New: `leer-quiebres.test.js` (2, real RO-pool
integration) + `detectar-patrones.test.js` (10: replay, recurrente,
critico, stock<min, coverage bands, verde watch, healthy, sistémico,
precio_riesgo, ordering).

### 2. Live run — PASS
`detectarPatrones` output: `stats = {productos:1471, con_datos_stock:1471,
piso_top_demanda:1.6786, candidatos:907}` → 140 critico / 171 rojo /
596 amarillo; tipos: 564 quiebre_recurrente, 272 riesgo_quiebre,
56 precio_riesgo, 15 quiebre_sistemico.

- Sorting: verified strictly non-increasing severidad (critico→…→verde). ✓
- Shape: all 907 carry `tipo`, `entidad_tipo`, `entidad_id`,
  `severidad`, `evidencia[]` of `{metrica, valor}`; 0 malformed. ✓
- Spot-check producto 973 vs raw SQL replay of `historial_stock`:
  `dias_en_quiebre` 34 ✓, episodes `[34]` ✓, `tasa_oos` 0.3778 ✓,
  EWMA demanda 4.0332 ✓, `stock_actual=0` → critico ✓.

### 3. Demand-math fidelity vs mercado-raiz — PASS
`estadisticaDemanda(id, 90)` from the mercado-raiz repo run against the
same DB, compared field-by-field with candidato evidencia:

| id | demanda | tendencia | cv | diasQ | margen_perdido | zona | indice |
|---|---|---|---|---|---|---|---|
| 973 | 4.0332 | -0.0312 | 0.268 | 34 | 748118.10 | SOBRE_MAX | 105.5 |
| 955 | 4.2789 | 0.0484 | 0.288 | 36 | 690912.29 | EN_RANGO | 112.0 |
| 969 | 1.6052 | -0.0626 | 1.0431 | 16 | 165279.80 | SOBRE_MAX | 116.4 |
| 687 | 0.9533 | -0.0362 | 0.861 | 2 | 8041.61 | SOBRE_MAX | 111.7 |
| 1178 | 1.0693 | -0.0578 | 0.9782 | 12 | 74657.73 | SOBRE_MAX | 118.2 |
| 1223 | 1.5515 | -0.0545 | 0.8892 | 1 | 6525.64 | BAJO_MIN | 94.0 |
| 14 | 1.9033 | -0.0694 | 1.016 | 11 | 25535.12 | SOBRE_MAX | 112.4 |

**Every value identical** — EWMA half-life 30d excluding quiebre days,
population σ, OLS on real day index, `posicionPrecio`/`indicePrecio`
boundaries (`<=min`→BAJO_MIN, `>max`→SOBRE_MAX, ×1000/10 rounding)
are faithful ports. `stock-serie.js` is a verbatim port of
mercado-raiz `server/models/stock-serie.js`.

### 4. Edge rules — PASS
- `critico` needs stock≤0 AND demanda>0: 140 producto candidatos, **0
  violations**; completeness — all zero-stock+demand products flagged
  (0 missing of 127/146 with demand; 19 zero-stock dead products
  correctly unflagged).
- stock<minimo+demand → rojo: verified via 687 (stock 5 < min 13 →
  rojo; coverage 5.24 > lead 2.5, so the min rule fired, not coverage).
- coverage<lead → amarillo / <lead/2 → rojo: unit-tested + code order
  correct (lead/2 checked before lead). Live verde case doesn't exist
  (0 products in the [lead, lead+7)∩tendencia>0 band — data, not bug);
  covered by unit test.
- quiebre_recurrente ≥2 episodes: 969 (4 eps, tasa 0.178≥0.15 → rojo),
  1178 (4 eps, tasa 0.133<0.15 → amarillo) ✓; critico products with
  ≥2 eps get `quiebre_recurrente`+critico (955) ✓.
- systemic ≥3: all 15 candidatos have `productos_con_quiebre≥3`;
  proveedor 7 = exactly 3 members ✓. Severity upgrade rule (any member
  enQuiebre → ≥rojo) present.
- precio_riesgo: 56 candidatos, **0 violations** of
  SOBRE_MAX+demanda≥p80 or BAJO_MIN+indice<85 (live data has 0 BAJO_MIN
  cases; both branches unit-tested).

### 5. Code review — PASS with one defect
- Prepared statements only (`?`→`$n`), no interpolation, no
  `Math.random`/`Date.now`; window anchored to DB `CURRENT_DATE` ✓.
- English comments, no dead code (all constants used). ✓
- `seriePrecio`: descending-sort + earliest-change-after-f semantics is
  correct; `pearson` returns null on n<2 / zero-variance ✓.
- `episodios` null paths: `episodiosN`, `durMedia`, `tasaOos`,
  `recurrencia30d`, `corrPrecioDisp` all honestly null; `(?? 0)`
  guards in `clasificarQuiebre` ✓.
- **Defect**: `dias_en_quiebre` reports **`0` instead of `null`** when
  the stock series is unavailable (`posiciones==null` — product with
  zero `historial_stock` rows). Verified live: a no-movs product emits
  `dias_en_quiebre: 0` in evidencia while `tasa_oos` and
  `episodios_quiebre` are correctly omitted. framework-quiebres.md:
  "If the stock series has gaps, `dias_en_quiebre` is `null` — report
  missing data, never invent it"; mercado-raiz's `calcularStats`
  returns `quiebre.dias = null`. Fix: keep `diasQ` null when
  `posiciones == null` (evidenciaBase's null filter drops it).

### 6. No regression — PASS
`.env` gitignored & untracked; tree clean; SPEC.md backlog item 7
marked ✅; PR body follows AGENTS format (Spec summary +
Implementation).

## Issues

- **should-fix** — `detectar-patrones.js:92-100` `diasQ` stays `0`
  when `posiciones == null` → invented `dias_en_quiebre: 0` in
  evidencia (violates the explicit framework "never invent" rule and
  diverges from `estadisticasDemanda`, which returns null). Invisible
  on current data (1471/1471 have movs) but is a stated-criterion
  violation. One-line fix: `const diasQ = posiciones ? <count> : null`.
- **note** — `leer-quiebres.js:82` `precios_historial.fecha::text`
  renders full timestamptz (`'2026-11-28 10:30:00-03'`). Lexicographic
  compare vs ISO dates still works, but the date part renders in the
  pool's session TZ, so day attribution can shift vs
  `historial_stock`'s `(fecha AT TIME ZONE 'UTC')::date::text`.
  Suggest `fecha::date::text`. Currently moot — `precios_historial`
  is empty, so `corr_precio_disponibilidad` is always null live.
- **note** — `sistemico` groups any product with a quiebre signal over
  the whole 90d window; the playbook signature says "in quiebre
  **within the same week**". Documented in code ("with stockout
  signals") — a deliberate-looking loosening, but it inflates
  membership (e.g. proveedor 1 → 315 members) and, since the seed
  maps proveedor↔categoria 1:1, produces near-duplicate
  proveedor/categoria candidatos.
- **note** — `corr_precio_disponibilidad` correlates **own** price vs
  availability; SPEC-07's `correlacion-precio` endpoint mentions
  Δcompetitor_price. Evidence-only, no classification impact; flag for
  the SPEC-07 task.
- **note** — `lead_real_estimado_d` duplicates
  `duracion_media_quiebre_d` verbatim in evidencia (redundant but
  honest). `alertas`/`estado`/`ean`/`vida_util_dias` are pulled but
  unused by this node — forward payload for later nodes, consistent
  with the SPEC table.

## VERDICT: CHANGES REQUIRED

Everything functional passes and the demand math is a perfect match to
mercado-raiz, but the invented `dias_en_quiebre: 0` on missing stock
series violates the framework's explicit null-fidelity rule (review
criterion: honest nulls). One-line fix; the two casting/systemic notes
above are worth addressing in the same iteration but are not blockers.
