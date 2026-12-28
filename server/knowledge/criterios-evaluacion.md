# Rubric — recommendation quality

Quality bar every `recomendacion` is evaluated against, 0–10 per
axis. A recommendation scoring <6 on any axis should not ship as-is.

## Relevance (0–10)

Does the recommendation address a real pattern detected in the
data? 10 = the evidence row-by-row reproduces the claim; 0 = generic
advice unrelated to this entity. Downgrade hard for recommendations
about products with no anomaly in the window.

## Actionable (0–10)

Can the reader execute it without guessing? 10 = concrete action
with owner and parameter ("raise `stock_minimo` of SKU MR00042 from
12 to 34", "review order status with proveedor X"). 0 = "monitor the
situation" with no trigger, owner or threshold.

## Data backing (0–10)

Is every number in `evidencia` traceable to source tables? 10 = all
figures come from `productos`/`ventas`/`historial_stock`/
`precios_competencia` with the window stated; 0 = invented figures,
missing window, or contradicting the deterministic stats.

## Estimated impact (0–10)

Is the impact quantified and honest? 10 = units or currency at stake
computed from real margins and demand (e.g. lost margin =
`(venta − costo) × demanda × dias_en_quiebre`), with `null` where
inputs are missing. 0 = absent impact or a magnitude the data
cannot support.

## Priority fit (0–10)

Does `severidad` match the traffic-light rules? 10 = severity,
`entidad_tipo` and ordering follow the framework exactly; 0 = a
cosmetic issue marked `critico`, or a shelf-empty fast-mover marked
`verde`.
