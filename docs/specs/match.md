# Spec: Matching recalls (slice 2)

Pick your car, then type a part number or describe the problem. A part number is looked up exactly, with no AI call. Plain words are compared by meaning against that car's recalls only. When nothing matches, the page says so plainly and sends you to NHTSA's VIN lookup, because a missed match never proves there's no recall.

**Status:** decided 2026-12-11 (O1–O6 as recommended, by Clark). Built 2026-12-11; waiting on Clark's look at the page.
**Depends on:** slice 1 (data loaded, `ingest_meta.status` = `complete`).
**Background:** ADR-001 (local spike notes); [ingest spec](ingest.md) for the data.

## Scope

| In | Out (later slices) |
|---|---|
| Vehicle picker (make → model → year) | Eval runs and threshold tuning (slice 3) |
| Part-number lookup, words search, the two combined | Eval viewer (slice 4) |
| One result per recall, with its details and advisories | MCP tool, deploy, rate limits (slice 5) |
| "No match" text, "data as of" line | VIN decode |

## The data, as search sees it

Measured on the loaded 2026-12-10 file:

| | Count |
|---|---|
| Vehicles (make + model + year) | 18,979 |
| Makes / make + model pairs | 693 / 5,397 |
| Search docs per vehicle | 3.2 on average, 53 at most |

A vehicle has so few recalls that a words search filtered to it ranks *all* of them. The hard part isn't finding candidates, it's deciding which ones are close enough to show (O3).

## Flow

```
make → model → year  (GET /api/vehicles, one step at a time)
          │
          ▼
POST /api/match { make, model, year, query }
  data not complete?  → 503 "Recall data is loading"
  vehicle unknown?    → 400
  part keys in query? → exact lookup on partKeys + vehicleKeys ── hits → part results (no AI call)
          │ no hits
  looks like only a part number? → no match (no AI call)
          │ has words
  embed query → $vectorSearch filtered to the vehicle → collapse to recalls → keep ≥ threshold
          │
  none left → no match
```

## Matching rules

| # | Rule |
|---|---|
| M1 | The vehicle is three fields, never parsed from the text (ADR D5). It must exist in the data, or the request is a 400. |
| M2 | `queryPartKeys(query)` (the same normalizer ingest used). Any key → exact lookup `{ partKeys: { $in: keys }, vehicleKeys: key }`. Hits are returned as part matches, and no embedding is made. |
| M3 | No exact hits, and the query is only a part number (it has part keys and no word of 4+ letters): no match, no AI call. "17045-T5R-A00 fuel pump" has words, so it goes on to M4. |
| M4 | Words: embed the query, `$vectorSearch` with `filter: { vehicleKeys: { $in: [key] } }` (O4). |
| M5 | Results are per recall: components of one campaign collapse into one result with the best score (golden labels are per campaign, ingest spec). |
| M6 | Keep results at or above the threshold (O3), best first, at most 5. |

Part matches say **"A recall covering your vehicle lists this part number"**, never "fits" (ingest spec, Part numbers).

## API

**`GET /api/vehicles`** → `{ makes: string[] }`; `?make=` → `{ models }`; `?make=&model=` → `{ years }`. Built once from `recall_matches` per load (`runId`) and cached in memory. Query values are only used as `Map` keys, never in a Mongo query.

**`POST /api/match`** `{ make, model, year, query }` →

```ts
{
  dataAsOf: string;                 // ingest_meta.dataAsOf
  via: "part" | "words" | "none";
  results: {
    campaign: string;               // "20V314000"
    components: string[];
    strength: "part" | "strong" | "possible";
    summary: string; consequence: string; remedy: string;
    receivedDate: string | null;
    doNotDrive: boolean | null; parkOutside: boolean | null;
    partNumbersRaw?: string[];      // part matches only
  }[];
}
```

No scores in the response (VectorRAGNuxt's lesson: a precise-looking number misleads). No `embedding`, `textHash` or `runId`.

## The page

- Three searchable selects, each loaded after the one before. Under them: "Not listed? NHTSA's file has no car recalls for it from 2015–2025. Check your VIN at nhtsa.gov/recalls."
- One text box: "Part number or what's wrong".
- Each result: campaign number, components, summary, consequence, remedy, date, and a strength label. The page drops the summary's opening "X is recalling certain [vehicles]" sentence (the O1 rule, `shared/utils/recall-summary.ts`), since the owner already picked the vehicle; the API and MCP tool keep the full text. No per-recall NHTSA link: nhtsa.gov refuses scripted requests, so the URL format couldn't be checked. The page links to nhtsa.gov/recalls, which searches by campaign number or VIN.
- **Advisories first and loud:** `doNotDrive` → "NHTSA: do not drive this vehicle until it's repaired." `parkOutside` → "NHTSA: park it outside, away from buildings, until it's repaired."
- Always, under the results: "Data as of {date}. Confirm with your VIN at nhtsa.gov/recalls."
- No match: "No recall in our copy of NHTSA's data matched this. That doesn't mean your vehicle has no recall: this search can miss, and the data is from {date}. Check your VIN at nhtsa.gov/recalls." (O5). **Never cut** (spike cut line).

## Protections

Carried over from VectorRAGNuxt's search spec, renumbered:

| # | Rule |
|---|---|
| R1 | `POST /api/match` accepts only `application/json` (415 otherwise). |
| R2 | Strict types: make, model, query strings; year an integer. Query 1–200 characters. Request values become a vehicle key string and part keys (letters and digits only); never Mongo operators. |
| R3 | No CORS headers. |
| R4 | Clients get a generic 502; the server logs `error.message` only, never queries. |
| R5 | Text renders with `{{ }}` only; `vue/no-v-html` is a lint error. |
| R6 | Host check (`host-check` middleware): localhost and the deployed host names (`NUXT_PUBLIC_HOSTS`, slice 5 A6). Plain-words searches share the daily budget (A4). |

## Tests

- **Unit:** body parsing (R1, R2), "only a part number" (M3), collapse to recalls (M5), threshold and labels (M6), vehicle lists.
- **Integration** (Atlas Local, fake OpenAI, the slice 1 fixture):
  - A part number finds its recall and makes **zero** embedding calls, typed any way (`17045-t5r-a00`, with spaces).
  - The Accord's pump number on a Civic finds 20V314000; the RAV4's number on an Accord finds nothing.
  - A made-up part number: no match, zero calls.
  - Words return only recalls covering that vehicle.
  - Two components of one recall come back as one result.
  - Data still `running` → the "loading" error.
- **By hand, real key (2 calls):** the first two "good enough" lines.

## Done when

- [x] 2018 Accord + "engine stalls" shows 20V314000 in the top 3 (second, after 23V858000, the other fuel-pump recall).
- [x] A part number from a recall record returns that recall, with no AI call.
- [x] No match shows the O5 text, and every result page shows "data as of".
- [x] `pnpm check` and integration tests green.

## Build plan

1. Match core in `server/utils/match.ts` (no h3 imports, like VectorRAGNuxt's `search.ts`): parsing, part path, words path, collapse. Unit + integration tests.
2. Routes: `/api/vehicles`, `/api/match`.
3. Page.
4. The two "good enough" lines by hand with the real key. **Stop for Clark.**

## Decisions

Settled by Clark 2026-12-11: all as recommended.

| # | Question | Decision |
|---|---|---|
| O1 | How is the vehicle picked? | **Three searchable selects from the data** (make → model → year). Free text can't be checked against the data, and ADR D5 already rules out parsing. 693 makes include trailer and RV makers; keep them all, since the select is searchable. |
| O2 | Part number or words: detect it, or ask the user? | **Detect** (M2–M3): exact lookup first, words only if that finds nothing and the query has words. One box, and no AI call for a part number. |
| O3 | Threshold before slice 3 tunes it | **Start from VectorRAGNuxt's 0.65 / 0.78** and label them "possible" / "strong", knowing they're placeholders: different data, different scores. Slice 3 sets them from the `tune` split. |
| O4 | `$vectorSearch` approximate (ANN) or exact (ENN, `exact: true`)? | **Exact.** At most 53 docs per vehicle, so exact costs nothing and can't miss a recall the approximate search skipped. Checked 2026-12-11: Atlas Local supports it with a filter; `numCandidates` must be left out. |
| O5 | The no-match wording (never cut) | **"No recall in our copy of NHTSA's data matched this. That doesn't mean your vehicle has no recall: this search can miss, and the data is from {date}. Check your VIN at nhtsa.gov/recalls."** Approved as written. |
| O6 | Show weak results under a "nothing close" note, or nothing? | **Nothing.** "none" golden entries expect nothing above the threshold; a list of weak recalls next to "no match" reads as a match. |

## Dependencies

No new packages. Copies from VectorRAGNuxt: `isJsonContentType` and body parsing (R1, R2), `match-strength.ts`, page pieces from `app/pages/index.vue`. Uses `@nuxt/ui` 4.13's `USelectMenu` (searchable by default; `virtualize` for the 693 makes).
