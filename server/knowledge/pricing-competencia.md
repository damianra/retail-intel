# Framework — competitor pricing

How `precios_competencia` (retail-radar snapshot) feeds pricing and
demand-shift analysis. The snapshot is append-only: one row per
`producto_id × cadena`, the "current" row per chain is the newest
`fecha_snapshot` — never average across snapshots.

## Market range and price zones

For each product, `min_mercado`/`max_mercado` are the min/max of the
chains' `precio` (null price = chain did not carry the SKU that day,
excluded). Price zone:

- `BAJO_MIN` — own `precio_venta` ≤ market min (matches or beats the
  cheapest chain).
- `EN_RANGO` — inside the market range.
- `SOBRE_MAX` — more expensive than every tracked chain.
- `SIN_DATOS` — no market data; report as-is, never estimated.

## Price index (IPR)

`indice = precio_venta / min_mercado × 100` — 100 = tied with the
cheapest chain, <100 undercuts the whole market, >100 premium. Null
when no market min exists.

## Promo signals

- `en_promo` on a chain row: `precio < precio_lista`.
- **Aggressive promo**: price more than **15%** under list — the
  threshold that historically moves demand toward the chain.
- A chain running aggressive promos on a top-quintile-demand product
  creates `PRESION_COMPETITIVA` pressure on our shelf.

## Price → demand → stockout chain

The causal link this analysis exists for: when a competitor prices
a SKU aggressively and we stay `SOBRE_MAX`, our demand dips (lost
share); when their promo ends or they stock out, demand snaps back
and can hit our replenishment unprovisioned — a promo-shadow
quiebre. Conversely, if we are `BAJO_MIN` on a fast mover, expect
extra pull: check coverage against that elevated demand.

- **Margin opportunity**: own price < **85%** of market min on a
  product with stable demand — room to raise price without losing
  the cheapest-position claim.
- Always pair a pricing signal with the demand stats of the same
  90-day window before recommending a price move — price alone
  explains nothing without velocity.

## Estimated elasticity

No elasticity model is fitted — use direction, not magnitude: on
top-quintile products, a move from `SOBRE_MAX` toward `EN_RANGO`
typically recovers demand; on slow movers price barely moves units.
Never predict numeric demand from a price change.
