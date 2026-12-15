# Spec: Measuring match quality (slice 3)

The matcher is graded on a fixed list of 45 test searches, each with the recalls a person says it should find (`eval/golden.json`). A run makes every search, scores the results, and saves them as a file, so two versions can be compared fairly. The first use is setting the "possible" and "strong" cut-offs, which are placeholders today.

**Status:** built 2026-12-11; decisions E1–E5 as recommended. Result below; labels reviewed by Clark 2026-12-15.
**Depends on:** slice 2 (match core), the golden set (v2, 45 queries, all `reviewed: false`).

## Scope

| In | Out |
|---|---|
| Label check against the loaded data | The eval viewer page (slice 4) |
| `pnpm eval run`, `tune`, `compare` | Changes to the ranking itself (new embedding text, model) |
| Two saved runs: placeholder cut-offs, then tuned ones | |

## The golden set

| Kind | Count | Graded by |
|---|---|---|
| `part` | 10 | Exact: the recalls found must equal the labels. |
| `problem` | 27 | Ranking and what's shown (below). |
| `none` | 8 | Nothing may be shown. |

Split: 17 `tune`, 28 `test`. Cut-offs are fitted on `tune` only and reported on `test`, so they aren't graded on the cases they were fitted to. **17 tuning searches is very few:** a cut-off set from them is a starting point, not a measured optimum.

A query's id is `MAKE|MODEL|YEAR :: query`, since the same words appear for two vehicles.

## Label check

Runs first, every time, because labels were written against the 2026-12-08 file and the data is now 2026-12-10. Every labeled campaign must still cover that query's vehicle. Any that doesn't fails the run, and the fix is to the label (runbook: "A golden label fails after a new file").

## Metrics

All on campaigns (components collapsed, as the page shows them).

| Metric | Of | Meaning |
|---|---|---|
| Hit@3 | `problem` | A grade-2 recall is in the top 3 of the full ranking. The "good enough" line. |
| nDCG@5 | `problem` | Ranking quality of the top 5, grades 2/1/0. Independent of cut-offs. |
| Found | `problem` | At least one labeled recall is **shown** (at or above "possible"). |
| Noise | `problem` | Unlabeled recalls shown, per search. |
| Quiet | `none` | Nothing shown. |
| Exact | `part` | Recalls found equal the labels. |

## Run files

`eval/runs/YYYY-MM-DD-<label>.json`, committed (spike D7: the viewer reads them at build time).

```ts
{
  label, ranAt, dataAsOf, embeddingModel, goldenVersion, unreviewed,
  cutoffs: { possible, strong },
  queries: [{
    id, kind, split, expected: { [campaign]: grade },
    ranked: [{ campaign, score, grade }],   // every recall of the vehicle, best first, before cut-offs
    shown: string[],                        // what the page would show
    metrics: { hit3, ndcg5, found, noise } | { quiet } | { exact }
  }],
  summary: { test: {...}, tune: {...} }
}
```

Scores are kept here, unlike the page: this file is for tuning, not for owners.

## Commands

| Command | Does | Cost |
|---|---|---|
| `pnpm eval check` | The label check only | Free |
| `pnpm eval run --label <name> [--possible n --strong n\|none]` | Label check, then every search; saves a run. Cut-offs default to the shipped ones | **1 embedding request** (all word queries in one batch) |
| `pnpm eval tune <run>` | Sweeps cut-offs over the run's saved scores on `tune`; prints the best | Free |
| `pnpm eval compare <a> <b>` | Test-split metrics side by side, and the call (below) | Free |
| `pnpm eval campaigns` | Writes `eval/campaigns.json`: names for every campaign id in any run, for the viewer ([viewer.md](viewer.md)) | Free (reads Mongo) |

The match core is split so a run reuses it with pre-made query vectors: the same filter, exact search and collapse as the page, no second copy of the logic.

## Comparing runs (written before any run)

Run 1 uses the placeholder cut-offs (0.65 / 0.78). `tune` picks new ones from run 1's `tune` scores. Run 2 uses them. Ranking is the same in both, so only cut-off metrics can differ, apart from tiny embedding drift (below).

The tuned cut-offs are **adopted** if, on `test`: Found + Quiet (as one share of `problem` + `none` searches) is at least run 1's, **and** Found drops by at most one search. Otherwise the placeholders stay and the spike records why.

## Result

2026-12-11, data as of 2026-12-10, golden v2 with all 45 labels unreviewed. Runs: `eval/runs/2026-12-11-placeholder.json`, `2026-12-11-tuned.json`.

| On `test` | Placeholder (0.65 / 0.78) | Tuned (0.678 / 0.687) |
|---|---|---|
| Hit@3 | 13/13 | 13/13 |
| nDCG@5 | 0.961 | 0.961 |
| Found | 13/13 | 11/13 |
| Noise per search | 0.62 | 0.00 |
| Quiet | 4/5 | 5/5 |
| Exact (part) | 10/10 | 10/10 |
| Right (found + quiet) | **17/18** | 16/18 |

**Call: keep the placeholders.** The tuned cut-offs lose two Found searches. Re-grading run 1's own scores at the tuned cut-offs gives the same 16/18, so drift didn't decide it.

What it shows:
- **Ranking is not the problem.** Every problem search has a labeled recall in its top 3.
- **No single cut-off separates right from wrong.** The lowest labeled best match is 0.653 ("keeps dying at red lights"), and the highest `none` best match is 0.673 ("car died in traffic" on a Corolla with no such recall). Any cut-off trades one for the other.
- **Tuned "strong" sat just above "possible"** (0.687 vs 0.678), so it would have called nearly every result strong. 0.78 stays.
- **Embeddings drift between calls.** The same query embedded twice scored up to 0.002 apart, enough to swap two near-tied recalls. `compare` warns about it.
- **Hit@3 at 100% may mean the golden set is easy.** Claude drafted it from the recall texts. The review below didn't change it.

### After the label review

2026-12-15, golden v3: Clark has checked all 45 labels, and five changed. Same cut-offs, run `eval/runs/2026-12-15-all-labels-reviewed.json`. (`2026-12-15-reviewed-labels.json` is the same labels, partway through the review.)

| Search | Change | Why |
|---|---|---|
| Escape, "hybrid just quit going" | 24V330000: 1 → 2 | Hybrid software shifts to neutral and the car loses drive power |
| Equinox, "engine revs but the car doesn't move" | 20V668000: 1 → 2 | A transmission leak can end in lost propulsion |
| Escape, both backup camera searches | 26V123000: 2 → 1 | It flips the image, it doesn't blank it |
| Jetta, "no low tire warning" | 22V815000: 2 → 1 | It only covers all four tires losing air at once |

On `test`, Right stays **17/18** and nDCG@5 goes from 0.961 to 0.978. On `tune`, Hit@3 is now 13/14, because the Jetta search has no grade-2 recall left to find. Its related recall still ranks first.

## Tests

- **Unit:** every metric with hand-worked cases, label check, the cut-off sweep (ties, no "strong" possible), the compare call.
- **Integration** (fixture + fake OpenAI): a run over a 4-query mini golden set makes exactly one embedding request and writes a file that round-trips.

## Done when

- [x] Label check passes on the loaded data (or the failing labels are fixed).
- [x] Two runs saved in `eval/runs/`.
- [x] The compare call is recorded in the spike, and the cut-offs in `match-strength.ts` match it.
- [x] `pnpm check` and integration tests green.

## Build plan

1. Split the words search out of `matchRecalls` (takes a vector).
2. Metrics, label check, sweep, compare: pure functions with tests.
3. `scripts/eval.ts` CLI. Integration test.
4. Label check on the real data. Run 1, tune, run 2, compare. **Stop for Clark.**

## Decisions

Settled 2026-12-11: all as recommended.

| # | Question | Decision |
|---|---|---|
| E1 | Run before you review the golden set? | **Yes.** Runs record how many labels are unreviewed. After your review, re-running is one request and re-tuning is free. Waiting would block the slice on review. |
| E2 | How is "possible" picked? | **The cut-off with the most `tune` searches right**: `problem` searches with a labeled recall shown, plus `none` searches showing nothing. Ties go to the higher cut-off (less noise). |
| E3 | How is "strong" picked? | **The lowest score where at least 90% of shown `tune` results are labeled.** If no score gets there, nothing is labeled "strong" and every words match says "Possible match". |
| E4 | What's in run files? | **Campaign ids, grades and scores only**, no recall text: small files, and the viewer can look text up if it needs it. |
| E5 | Commit run files? | **Yes**, as spike D7 says: the viewer is built from them, and they're the record of what was measured when. |

## Dependencies

No new packages. Copies from VectorRAGNuxt `scripts/lib/eval.ts`: nDCG, `mean`. Its bootstrap and win/loss rules aren't copied: with 28 test searches and a cut-off-only change, the simpler pre-registered rule above says the same thing more plainly.
