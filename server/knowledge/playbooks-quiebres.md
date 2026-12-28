# Playbooks — recurring stockout patterns

Operational playbooks for the three quiebre patterns the analyst
must recognize. Each playbook lists the detection signature and the
standard recommendation.

## Playbook: recurring top-seller quiebre

**Signature**: product with `demanda_diaria` in the **top quintile**
(p80) of the moving catalog, with ≥2 quiebre episodes in the 90-day
window and a `stock_minimo` clearly undersized for its demand
(coverage at reorder < lead time even after replenishment).

**Diagnosis**: the minimum was set for yesterday's demand. Classic
fast-mover starvation — ordering more per cycle does not help
because the reorder *trigger* is too low.

**Action**: raise `stock_minimo` to `demanda_diaria × (lead_dias +
buffer)` using the standard formula; flag the SKU for weekly
review. This is a parameter fix, not a one-off purchase.

## Playbook: unplanned promo stockout

**Signature**: quiebre episode immediately after a competitor or own
promo window — for own promos, demand spike above the CV band the
days before; for chain promos, `precios_competencia` shows
`precio < precio_lista` (>15% under list = aggressive promo) during
the days preceding the stockout, then our product sells out as
demand shifts back.

**Diagnosis**: demand was lifted by a promo nobody provisioned for.
The quiebre is a forecasting miss, not an execution miss.

**Action**: register the promo window in the run evidence; recommend
a promo-overlay factor on `stock_minimo` for the next campaign and a
pre-promo stock check for the affected category.

## Playbook: systemic stockout by category or supplier

**Signature**: ≥3 products sharing `proveedor_id` (or category) in
quiebre within the same week, while unrelated products stay healthy.

**Diagnosis**: the failure is upstream — supplier lead-time breach,
missed delivery, or a category-level replenishment bug. Per-SKU
actions will not fix it.

**Action**: escalate at `proveedor`/`categoria` entity level
(`entidad_tipo`), not per product: recommend an order-status review
with the supplier, verify its `tiempo_entrega_*` params against
actual arrivals, and hold the category's reorder buffer at +7 days
until resolved.
