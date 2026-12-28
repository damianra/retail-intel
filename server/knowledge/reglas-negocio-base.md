# Base business rules

Non-negotiable rules of the source operation. They are seed
knowledge — the dynamic lifecycle of new rules (proposal →
approval → activation) lives in `reglas_negocio` (SPEC-09); this
document is what those rules must not contradict.

## Purchase-order approval

Every `orden_compra` with `monto_total > $50,000` ARS requires human
approval (`requiere_aprobacion` / `PENDIENTE_APROBACION`). No agent
output auto-approves an order — recommendations propose, humans
dispose. Manual orders are also sanity-capped at **10,000 units**
per line.

## FEFO

Stock always leaves **First-Expired-First-Out**: lotes are consumed
ordered by `fecha_vencimiento` ascending, non-perishables
(`fecha_vencimiento NULL`) last. Any pick/replenishment suggestion
must respect FEFO — never recommend consuming newer lotes first.

## Dead stock

`DEAD_STOCK`: product with **no sales in the last 90 days** and
units on hand. Severity by immobilized capital (`stock × costo`):
- `ALTA` — capital > **$350,000** ARS (~top 6% of dead stock).
- `MEDIA` — capital > **$150,000** ARS (~p80).
- `BAJA` — below that, still listed for liquidation review.

## Excess coverage

Coverage above **60 days** of `demanda_diaria` is excess
(`exceso_cobertura_dias`) — capital parked on the shelf; flag for
order pacing, not for stockout playbooks.

## Expiration window

Perishable alert window per product: `min(15, max(1, floor(
vida_util_dias × 0.4)))` days — products without `vida_util_dias`
use 15. Severity: `ALTA` expired or ≤ `max(1, window/3)` days,
`MEDIA` ≤ window, `BAJA` ≤ 2× window.

## Pricing bounds

`SOBRE_MAX` (own price above every tracked chain) on a fast mover is
a competitiveness problem; `BAJO_MIN` below 85% of market min is a
margin leak. Both thresholds per the pricing-competencia framework —
recommendations must cite the zone and the index, not a gut call.
