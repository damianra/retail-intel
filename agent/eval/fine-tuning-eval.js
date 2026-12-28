// Task 25: re-evaluate fine-tuning against accumulated feedback
// (D4 — "no fine-tuning until we have our own dataset").
//
// `evaluarFinetuning` is the pure scorecard — the CLI wraps it with
// live DB pulls. `npm run eval:finetuning` → JSON report; exit 1 =
// "fine-tune now" so it can gate a future pipeline.

// Minimum labeled data before fine-tuning is even discussable —
// orders of magnitude below any useful QLoRA set on purpose: the
// dataset is the precondition, not the trigger.
export const MIN_LABELED = 300;
// Contract quality the current model should reach with prompt +
// retry tweaks before training is on the table.
export const JSON_RATE_FLOOR = 0.9;
// Acceptance KPI floor (SPEC-10.4 target is >60%) — only judged
// once enough votes exist to mean anything.
export const ACEPTACION_FLOOR = 0.6;
export const ACEPTACION_MIN_VOTOS = 50;

export function evaluarFinetuning({ votos, utiles, recs_utiles, recs_votadas, json_ok, json_fallidos, fallbacks }) {
  const jsonRate =
    json_ok + json_fallidos > 0 ? json_ok / (json_ok + json_fallidos) : null;
  // SPEC-10.4 KPI is rec-level: % of voted recs marked util at least
  // once — same formula as metrics.model.js, not the vote share.
  const aceptacion = recs_votadas > 0 ? recs_utiles / recs_votadas : null;

  const checks = [
    {
      senal: 'dataset_volume',
      valor: votos,
      umbral: `>= ${MIN_LABELED} labeled votes`,
      suficiente: votos >= MIN_LABELED,
      nota: "votes are thin, noisy supervision — even at threshold they'd need golden-case expansion before training",
    },
    {
      senal: 'contract_failures',
      valor:
        jsonRate == null
          ? 'sin llamadas LLM'
          : `${(jsonRate * 100).toFixed(0)}% valid JSON (${fallbacks} template fallbacks)`,
      umbral: `< ${JSON_RATE_FLOOR * 100}% sustained`,
      suficiente: jsonRate != null && jsonRate < JSON_RATE_FLOOR,
      nota: 'contract misses are cheap to fix in prompt/parsing — not a training signal',
    },
    {
      senal: 'acceptance',
      valor:
        aceptacion == null
          ? 'sin votos'
          : `${(aceptacion * 100).toFixed(0)}% recs útiles (${recs_votadas} votadas)`,
      umbral: `< ${ACEPTACION_FLOOR * 100}% with >= ${ACEPTACION_MIN_VOTOS} voted recs`,
      suficiente:
        aceptacion != null &&
        aceptacion < ACEPTACION_FLOOR &&
        recs_votadas >= ACEPTACION_MIN_VOTOS,
      nota: 'low acceptance only counts once there is enough volume to mean anything',
    },
  ];

  // Data is the gate (D4): a quality trigger only counts once the
  // labeled dataset exists — training without data is impossible.
  const volumen = checks.find((c) => c.senal === 'dataset_volume').suficiente;
  const calidad = checks
    .filter((c) => c.senal !== 'dataset_volume')
    .some((c) => c.suficiente);
  const veredicto = volumen && calidad ? 'FINE_TUNE' : 'KEEP_BASE';
  return {
    checks,
    veredicto,
    nota:
      veredicto === 'KEEP_BASE'
        ? 'Dataset too small and/or quality signals healthy — stay on RAG + versioned rules (D4).'
        : 'At least one trigger fired — collect the golden fine-tuning set and re-evaluate.',
  };
}
