# Spec: Loading the recall data (slice 1)

The matcher can only find recalls it has loaded. This step downloads NHTSA's public recall file, keeps the car recalls for model years 2015–2025, and stores them in MongoDB so they can be searched by part number or by a problem in plain words. Each piece of recall text is sent to OpenAI to be turned into a search vector once, and never again unless the text changes.

**Status:** decided 2026-12-08 (O1–O4 settled by Clark). Built 2026-12-10/11; the real load completed 2026-12-11. Procedures: [runbook](../runbook.md).
**Depends on:** slice 0 (repo copied from VectorRAGNuxt, `pnpm check` green).
**Background:** ADR-001, data and search (local spike notes).

## Scope

| In | Out (later slices) |
|---|---|
| Download, unzip, parse, filter, group | Searching (slice 2) |
| Part-number normalizing | VIN decode |
| Embedding with dedupe and resume | Scheduled refresh |
| Mongo collections and indexes | Equipment, tire and child-seat recalls |

## The data

Source: `https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip`. One tab-separated text file (layout in NHTSA's `RCL.txt`), UTF-8, 29 fields per row.

Measured by `pnpm ingest --dry-run` on the 2026-12-10 file:

| | Count |
|---|---|
| Rows in the file | 249,128 |
| Vehicle rows, model years 2015–2025 | 160,340 |
| Campaigns | 9,801 |
| Campaign × component name (search docs) | 11,805 |
| Unique embedding texts | 10,189 (11,792 without the O1 strip) |
| Texts shared by more than one campaign | 841 |
| Search docs with part numbers / with no usable key | 6,124 / 703 (mostly "N/A") |
| Distinct part keys | 10,700 |

Many campaigns share a defect and differ only in the vehicle list, so stripping the opening sentence also cuts the embedding count by about 14%.

How the rows are shaped:
- `RCL_CMPT_ID` covers **one vehicle**. Its rows repeat once per part number, so it can't be the grouping key.
- Part lists are **campaign-wide**. Every vehicle in a recall carries the same list (true for all 4,571 multi-vehicle search units with part numbers), so the data never says which part fits which vehicle.

## Pipeline

```
pnpm ingest:download ──► data/FLAT_RCL_POST_2010.zip  (gitignored)
pnpm ingest
  unzip -p (one named entry, streamed)
  ──► parse row ──► keep V, 2015–2025 ──► group by campaign × component name
  ──► normalize part numbers ──► build embedding text + hash
  ──► upsert recall_campaigns, recall_matches ──► embed missing hashes ──► mark complete
```

## Collections

**`recall_campaigns`**: one per campaign. Holds what the page shows.

| Field | From |
|---|---|
| `_id` | `CAMPNO` |
| `manufacturer` | `MFGNAME` |
| `summary`, `consequence`, `remedy`, `notes` | fields 20–23, cleaned |
| `receivedDate` | `RCDATE` (YYYYMMDD → date) |
| `doNotDrive`, `parkOutside` | fields 28–29 → boolean |

**`recall_matches`**: one per campaign × component name. This is what gets searched.

| Field | Notes |
|---|---|
| `_id` | `CAMPNO:COMPNAME` |
| `campaign`, `component` | |
| `vehicleKeys` | `["HONDA\|ACCORD\|2018", ...]`, the vector search filter |
| `partKeys` | `["17045T5RA00", ...]`: normalized part numbers, matched exactly together with `vehicleKeys` |
| `partNumbersRaw` | As NHTSA wrote them, for display |
| `textHash`, `embedding`, `embeddingModel` | See [Embedding](#embedding) |
| `runId` | The ingest run that last saw this doc |

**`ingest_meta`**: one doc. `{ dataAsOf, runId, status: "running" | "complete", counts }`. `dataAsOf` comes from the download's `Last-Modified` header.

Indexes: unique `_id`s, a multikey index on `partKeys`, and the vector index on `embedding` with `vehicleKeys` as a filter field. A part lookup queries `{ partKeys, vehicleKeys }` but indexes only `partKeys`: MongoDB can't put two array fields in one compound index.

## Part numbers

The same normalizer runs on stored numbers and on what the user types, so `88810-aa500` finds `88810AA500`.

A part match means **a recall covering your vehicle lists this part number**, not that the part fits your vehicle. The page and the MCP tool say it that way. A Civic owner who enters the Accord's pump number from the same recall gets that recall back.

Rules, in order, each with a real example as a unit-test fixture:

| # | Rule | Example in → key |
|---|---|---|
| P1 | Drop text in parentheses | `88810AA500 (Elantra)` → `88810AA500` |
| P2 | Split on `,` `;` `/`, the word "and", and `&` with spaces around it. A `&` without spaces is part of a name. | `81230-1W010 and 81230-1W030`, `1112159 & 1112222` → two numbers each; `K&N 81-0300` kept whole |
| P3 | Keep what follows the last `:` | `VW:Part-No.: 5Q0.614.517.DS` → `5Q0614517DS` |
| P4 | Remove space-separated words that are all letters and 4+ long. A hyphenated piece is not a word. | `NX61-2D251-BNA Left Rear Caliper` → `NX61-2D251-BNA`; `Braun part number 509541` → `509541`; `KDNR-66S01` kept whole |
| P5 | Uppercase, remove everything but letters and digits | `5Q1 905 865` → `5Q1905865` |
| P5b | If several pieces are left, also store each piece that has a digit as its own key | `700-000434 P` → `700000434P` + `700000434`; `SU82200001 – SU83900100` → both ends |
| P6 | Keep only 5–30 characters with at least one digit | `N/A`, `The old software…` → dropped |
| P7 | If the raw field is exactly 100 characters, drop the last number (NHTSA cut it off) | |
| P8 | Remove `*` wildcards and keep the rest as an exact number | `LX6B-6B629-E*` → `LX6B6B629E` |

P4 keeps short letter groups like `P JXE` in `8W0857706 P JXE` (a VW suffix). P5b may store a few extra keys; that's acceptable because every lookup is also limited to the user's vehicle. These rules are guesses tested against the 2026-12-08 file, which is why the dry run prints a sample of keys for a person to check before anything is stored.

## Embedding

- **Text:** component name, defect summary and consequence, cleaned with `cleanText` (copied from VectorRAGNuxt). The opening "X is recalling certain [vehicles]." sentence is removed first (O1), unless it is the whole summary: then it holds the defect too, and stays.
- **Hash:** SHA-256 of embedding model + dimensions + text. Changing the model changes every hash, so old vectors are never mixed with new ones. When a doc's hash changes, the same write removes its old vector.
- **Once per unique text:** before calling OpenAI, ingest copies the vector from any doc that already has the same hash, from this run or an earlier one. Only hashes with no vector anywhere get embedded.
- **Batches** of 100 texts, so 102 requests for a first full load (10,189 texts; the longest is 2,070 characters). [VERIFY] the free tier's embedding limits, and OpenAI's per-request input and token caps, before the real run.
- **Resume:** a daily-limit or quota error stops the run cleanly, with `status` still `running`. Running `pnpm ingest` again picks up the docs that still have no vector.
- **Stale docs:** after a complete run, docs with an older `runId` are deleted.

Search (slice 2) refuses to run unless `status` is `complete`.

## Protections

| # | Rule |
|---|---|
| R1 | The download URL is a constant, not an input. HTTPS only. |
| R2 | The download is capped at 100 MB and the extracted stream at 1 GB. Past either cap, the run aborts. |
| R3 | Only the expected file inside the zip is read, streamed with `unzip -p` (arguments as an array, no shell). Nothing from the archive is written to disk. |
| R4 | Recall text is stored and shown as plain text, never HTML, and cleaned on the way in. |
| R5 | The API key comes from the environment and is never logged. Errors log the status and code, not request bodies. |
| R6 | `--dry-run` makes no OpenAI calls and no database writes. |

## Commands

| Command | Does |
|---|---|
| `pnpm ingest:download` | Fetches the zip into `data/` and records `Last-Modified` |
| `pnpm ingest --dry-run` | Parses and reports counts plus 20 sample part keys. Free. |
| `pnpm ingest [--db name]` | Full load. Embeds only missing hashes. |

## Tests

- **Unit:** row parsing (29 fields, rows with a wrong field count counted and skipped, dates), vehicle keys, every P rule with its fixture, text building and hashing, grouping (repeated rows, names that differ only in spacing, part numbers collected per search unit).
- **Integration** (Atlas Local + the fake OpenAI from VectorRAGNuxt), on a 54-row fixture cut from the real file (Accord, Civic, Camry, Elantra, Jetta). These cases are covered, along with stale cleanup, text that starts with `$`, and vector search filtered by vehicle:
  - The first run embeds each unique text once.
  - A second run makes zero embedding calls.
  - Changing one summary re-embeds one text.
  - A campaign missing from the new file is removed.
  - A quota error mid-run, then a rerun, finishes with every doc embedded.
- **Data check:** `--dry-run` on the real file reproduces the counts above (for the 2026-12-08 file).

## Done when

- [x] Dry-run counts match the table above.
- [x] Clark has checked the 20 sample part keys.
- [x] Real run complete. Embedding calls ≈ unique texts ÷ 100 (102 calls, 10,189 texts, 135 s).
- [x] Every `part` query in `eval/golden.json` has its expected campaigns in `partKeys` for its vehicle (a script check, not search yet). The dry run prints it: 12/12.
- [x] `pnpm check` and integration tests green.
- [x] The runbook has "Load the recall data".

## Build plan

1. Parse, filter, group (pure functions + unit tests).
2. Part normalizer, P1–P8, with fixtures.
3. Download script and unzip stream with caps (R1–R3).
4. Dry-run report on the real file. **Stop for Clark's check.**
5. Mongo writes, indexes and stale cleanup. Done: vectors are set by the test until step 6.
6. Embedding: dedupe, batches, resume (fake first), then the one real run.
7. Docs: runbook and README line.

## Decisions

Settled by Clark 2026-12-08.

| # | Question | Decision |
|---|---|---|
| O1 | Strip the opening "X is recalling certain [list of vehicles]." sentence from the embedding text? | **Yes, strip it.** It lists dozens of other models and drowns out the defect; the vehicle filter already handles vehicles. Changing this later means paying to re-embed everything. |
| O2 | Add the manufacturer's component name to the text (+2,777 texts)? | **No** for now. Revisit if part-name searches score poorly. |
| O3 | Wildcard part numbers: exact after removing `*` (P8), or prefix match? | **Exact** for now; prefix matching later. |
| O4 | Store vectors as plain arrays or packed float32? | **Arrays**, the same as VectorRAGNuxt (~145 MB). Revisit at deploy if Atlas M0 storage is tight [VERIFY M0 limit and packed-vector support]. |

## Dependencies

No new packages. Needs `unzip` on the PATH (and `zip` for the unit tests) and Docker for Atlas Local. Uses Node's `readline`, `crypto` and `child_process`.
