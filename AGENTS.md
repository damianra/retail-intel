# AGENTS — retail-intel

Retail intelligence agent with RAG + dashboards, sibling repo of
mercado-raiz / bridge-guard / retail-radar. Designed to **couple all
applications later** — data contracts and the API must stay clean from
day one.

**Source of truth**: `SPEC.md` (requirements per SPEC, prioritized
backlog with dependencies, out-of-scope list, open questions).

## Language and style

- All documentation, code comments, tests and commit/PR messages are
  written in **English**.
- Comments only when strictly necessary — code must be
  self-explanatory.
- This repo is a **production service**, not a demo: real error
  handling, no placeholder code, tests wherever the change needs them.

## Workflow

One task at a time, taken from the `SPEC.md` backlog in order
(respect priority and dependencies — never start a task whose
dependencies are not merged):

1. Create a branch named after the SPEC it implements:
   `spec-<NN>-<short-slug>` (e.g. `spec-02-data-model`,
   `spec-05-analista-quiebres`). **One branch = one task = one PR.**
2. Implement to the SPEC's "Verified by" acceptance criteria, at
   production standard.
3. Keep documentation up to date (SPEC.md, AGENTS.md, `.env.example`,
   module docs) inside the same PR.
4. Open the PR. The PR body **must** contain:
   - **Spec summary**: a high-level summary of the SPEC being
     implemented (goal, requirements, acceptance criteria) — not the
     full text.
   - **Implementation**: what was actually built, files/modules
     touched, and how each acceptance criterion was met.
   - The subagent's validation report gets added as a comment before
     merging.
5. **Functional validation by subagent**: dispatch a subagent to
   functionally validate the implementation (run the app and tests,
   verify every "Verified by" item, exercise the feature end to end).
   The subagent writes a validation report with a verdict:
   - **Approved** → merge the PR.
   - **Changes required** → fix on the same branch and re-validate;
     repeat until approved.
   The report is posted as a PR comment — it is **not** a project
   file; delete any local copy after posting.
6. **Back to main**: after the merge, `git checkout main && git pull`
   before opening the next branch — never branch off a stale main.

## Reuse before writing

| Sibling repo | What to reuse |
|---|---|
| `harness-langgraph/` | LangGraph graph, PG checkpoints, metrics, Ollama client |
| `bridge-guard` | LLM timeouts/fallbacks, multi-DB PG pools, JWT auth + rotating refresh |
| `mercado-raiz` | `ui.jsx`, MVC conventions, idempotent `schema.sql`, `competencia-dwh.js` |

## Governing principle

Every number the user sees is computed by SQL/code; the LLM **only
narrates and classifies** — never arithmetic or business rules. With
Ollama down, a run must still complete with template-based narrative
(`metadata.llm=false`).
