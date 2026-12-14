# Spec: Eval viewer (slice 4)

A page at `/evals` shows how well the matcher does on the 45 test searches. Pick two saved runs and see them side by side: the totals, then every search with what it should find, and whether each run got it right. It's read-only and built from the run files in `eval/runs/`, so it never runs a search or calls OpenAI.

**Status:** built 2026-12-12; decisions V1–V6 as recommended. Waiting on Clark's look.
**Depends on:** slice 3 (run files, `shared/types/eval.ts`).

## Scope

| In | Out |
|---|---|
| `/evals` page: run pickers, totals, per-search table with details | Charts (first thing cut if behind, spike cut line) |
| Campaign names for the ids in runs | Running or editing evals from the page |
| A link from the home page | Reviewing golden labels in the page |

## Good enough (spike)

The viewer shows at least two runs side by side, with each search's pass or fail and what was expected.

## Page layout

```
How well does this work?                       ← 2–3 plain sentences + caveats
Run A [placeholder ▾]   Run B [tuned ▾]
┌ Totals (test split) ─────────── A ──── B ┐   ← the compare table, and its call
├ Searches  [split ▾] [kind ▾] [☐ only where A and B show different recalls] [☐ only fails]
│ Search                         Expected        A    B
│ 2018 Honda Accord: "engine…"   20V314000 Fuel  ✓    ✓   ▸ ranked list, scores,
│ …                                                         cut-off line, grades
```

Each row opens to show both runs' ranked recalls (top 5), with score, grade and where the cut-off fell. Searches in only one run show "not in this run".

## Rules

| # | Rule |
|---|---|
| W1 | A search passes when: **problem**, a labeled recall is shown (Found); **none**, nothing is shown (Quiet); **part**, the recalls found equal the labels (Exact). |
| W2 | Totals are the `test` split, the same numbers and adoption call as `pnpm eval compare`, from the same functions. |
| W3 | Defaults: A = second-newest run, B = newest. |
| W4 | No scores or recall text beyond what run files and the campaign names file hold. |

## Build plan

1. `pnpm eval campaigns` (free): writes `eval/campaigns.json` for every campaign id in any run (V3).
2. Pure helpers in `shared/utils/eval-view.ts`: join two runs by query id, pass rule, filters. Unit tests.
3. Server route reads run files at build time; `/evals` prerendered (V1). Page and home-page link.
4. `pnpm build`, open `/evals` locally, screenshots. **Stop for Clark.**

## Tests

- **Unit:** join (search in one run only, renamed label), pass rule per kind, each filter, defaults with 0, 1 and 3 runs.
- **Build:** `pnpm build` prerenders `/evals` with no database or key set.

## Done when

- [x] `/evals` shows two runs side by side, each search's pass or fail and what was expected.
- [x] Works from a build with no database or OpenAI key.
- [x] Spec and runbook updated (README line proposed to Clark).
- [x] `pnpm check` green.

## Decisions

Settled 2026-12-12: all as recommended.

| # | Question | Decision |
|---|---|---|
| V1 | How does the page get the runs? | **A server route reads them, bundled with Nitro's server assets, and `/evals` is prerendered.** The page is plain HTML plus its data (~100 KB for two runs); the database isn't involved, as D7 says. |
| V2 | What counts as pass? | **W1 above.** Hit@3 and nDCG show in the totals and the row details, not as pass or fail, because the page shows cut-off results. |
| V3 | Campaign ids alone mean nothing to a visitor. Add names? | **Yes: a separate `eval/campaigns.json`** (component and manufacturer per id, ~110 ids), from a free command reading Mongo. Run files stay as saved (E4 holds). Alternative: ids only. |
| V4 | Picking runs | **Two dropdowns, defaults W3**, plus filters for split, kind, "only where A and B show different recalls" and "only fails". |
| V5 | Link from the home page? | **Yes**, a small "How well does this work?" link under the search. |
| V6 | What do the caveats say? | **Plainly:** 45 searches, how many labels aren't checked by a person yet, labels drafted with AI help, 18 test searches is a small sample. The page reads the unreviewed count from the run, so it updates after your review. |

## Dependencies

No new packages. Uses @nuxt/ui's table (`v-model:expanded`, `#expanded` slot) and Nitro's `serverAssets`: `eval/` is bundled as `assets:evals`, its `dir` resolved from `server/`.

**On phones:** each row of the search table stacks (search, expected recalls, Run A, Run B, then the results toggle), so nothing scrolls sideways. Fixed 2026-12-13.
