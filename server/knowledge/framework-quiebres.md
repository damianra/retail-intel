# Framework — stockout analysis (quiebres)

Reference framework for analyzing stockouts in mercado-raiz. All
thresholds below are the ones the source system actually computes —
never substitute generic retail rules.

## Detection window and denominators

- Analysis window: **90 days** of `ventas` + `historial_stock`.
- A **quiebre day** is a day the stock series sits at 0. Quiebre days
  come from the `historial_stock` movement chain, not from "no sale
  recorded".
- Quiebre days are **excluded from every demand denominator**: daily
  demand, CV and trend are computed over eligible (non-quiebre) days
  only — otherwise demand is underestimated exactly where it matters.
- If the stock series has gaps, `dias_en_quiebre` is `null` — report
  missing data, never invent it.

## Demand and stock state

- `demanda_diaria`: exponential weighted mean over the window,
  half-life **30 days** (recent days weigh more).
- Product stock state (source enum): `CRITICO` when `stock_actual =
  0`, `STOCK_BAJO` when below `stock_minimo`, else `OK`.
- Coverage: `stock_actual / demanda_diaria` days of stock left. A
  product with zero demand is never "at risk" — it is dead stock.

## Severity traffic-light

Map to recommendation `severidad`: `verde | amarillo | rojo |
critico`.

- `critico`: stock = 0 **and** positive demand — the shelf is empty
  while customers keep asking.
- `rojo`: coverage < half the supplier lead time, or stock below
  `stock_minimo` with sustained demand.
- `amarillo`: coverage < lead time (`RIESGO_LEAD`) or trending demand
  with thin buffer.
- `verde`: informational — watch list, no action needed yet.

## Safety stock and reorder point

Same math mercado-raiz uses for suggested orders:

- Safety stock: `z × σ_demanda × √lead_dias` with **z = 1.65**
  (~95% service level).
- Target stock: `demanda_diaria × (lead_dias + 7)` + safety stock —
  7 days of buffer on top of the lead.
- Suggested order: `max(objetivo − stock_actual, 2 × stock_minimo −
  stock_actual, 1)` — the floor of twice the minimum avoids
  micro-orders.

## Lead time resolution order

`producto_proveedor.lead_dias` (explicit) → supplier
`(tiempo_entrega_min_dias + tiempo_entrega_max_dias) / 2` →
`proveedores.tiempo_entrega_dias`. Always resolve in that order and
report which source was used.

## Root-cause analysis (RCA)

For each quiebre episode classify the cause before recommending:

1. **Demand spike** — demand surge above CV/trend baseline.
2. **Lead time** — coverage < lead; replenishment arrived late.
3. **Promo not provisioned** — quiebre during/after a chain promo
   window (see pricing-competencia).
4. **Supplier/systemic** — multiple products of the same
   `proveedor_id` or category in quiebre simultaneously.
5. **Data gap** — missing `historial_stock` days; flag, don't guess.
