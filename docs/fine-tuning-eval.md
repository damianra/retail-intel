# Fine-tuning re-evaluation (task 25)

D4 set the default: **no fine-tuning until we have our own dataset** —
specialization comes from RAG + versioned rules + domain prompts. This
is the scheduled re-evaluation now that feedback (task 15) and the
golden eval (task 18) exist.

## Verdict — `KEEP_BASE` (2026-12-28)

Do **not** fine-tune. The dataset gate isn't close, and the quality
signals that would argue for a bespoke model are either healthy or
cheap to fix without training.

## Snapshot (live DB)

| Signal | Value | Threshold | Triggered? |
| --- | --- | --- | --- |
| Labeled dataset | **2 votes** (1 útil) across 2 recs | ≥300 votes | no — 150× short |
| Contract failures | 82% valid JSON (9/11), 2 template fallbacks | <90% sustained | flagged — watch item, not a training signal |
| Acceptance | 50% of voted recs útil (n=2) | <60% **with** ≥50 voted recs | no — below minimum volume to mean anything |
| Golden eval (task 18) | 100% deterministic accuracy (9 cases) | — | healthy |

18 LLM calls / 24 recs / 15 OK corridas so far — tiny sample.

## Why this is right, not just technically passing

- **Data first**: 2 noisy up/down votes are not a training set. Even
  at the 300-vote gate, supervision would need golden-case expansion
  (paired input→expected output), not raw votes.
- **Contract misses (82%)** are prompt/parsing issues — the fallback
  templates already cover them, and prompt iteration is hours, not a
  training pipeline.
- **Acceptance** can't be judged at n=2. The ≥50-vote floor prevents
  noise from flipping the verdict.
- Specialization is **already working** through the intended channel:
  versioned rules → `knowledge_docs` → RAG context → `reglas_aplicadas`.

## What would flip the verdict

`npm run eval:finetuning` re-scores the same gates and exits 1 on
`FINE_TUNE`. Requires **both**:

1. **Dataset gate** — ≥300 labeled votes.
2. **Any quality trigger** — valid-JSON rate <90% sustained, or
   acceptance <60% with ≥50 voted recs (SPEC-10.4's rec-level KPI:
   `recs_utiles / recs_votadas`, same as `/api/metrics`).

Re-run after feedback accumulates (target: quarterly, or whenever
`/api/metrics` shows acceptance slipping under 60% at volume).
