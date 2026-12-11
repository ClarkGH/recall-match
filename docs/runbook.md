# Runbook

Step-by-step procedures for keeping the recall data loaded and searchable. Each command is safe to run again: it only redoes the work that changed. For first-time setup, see the [README](../README.md#run-it).

**Before any of these:** `docker compose up -d`, and a `.env` with `NUXT_MONGODB_URI` and `NUXT_OPENAI_KEY` (copy `.env.example`). Also needs `unzip` on the PATH.

**The pipeline:**

```
pnpm ingest:download   → data/FLAT_RCL_POST_2010.zip   (free; NHTSA's public file, ~15 MB)
pnpm ingest --dry-run  → counts and sample part keys    (free; no OpenAI, no database)
pnpm ingest            → Mongo + indexes                (embeddings; ~100 requests for a first load)
```

`data/` isn't committed. Mongo's data lives in a Docker volume. Details: [docs/specs/ingest.md](specs/ingest.md).

---

## Load the recall data

**When:** first setup, or to pick up NHTSA's latest file (it changes most days).

1. `pnpm ingest:download`. It prints the file's date (`data as of …`).
2. `pnpm ingest --dry-run`. Read the counts and the 20 sample part keys, and check that the golden part labels end with `N/N part labels ok`.
3. `pnpm ingest`. Only new or changed recall text is sent to OpenAI. Recalls that left the file are removed at the end.

**Check:** the last lines say `Complete. Removed N stale search docs…`. Only then is the data marked complete (`ingest_meta.status`), so a half-finished load is never mistaken for a full one.

| Load | Requests | Time (measured 2026-12-11) |
|---|---|---|
| First, empty database | 102 | ~2.5 min |
| Again, nothing changed | 0 | ~10 s |

**A golden label fails after a new file:** NHTSA added or changed a recall for that vehicle. Look the campaign up, then fix the entry in `eval/golden.json` and its `dataAsOf`.

## If a load stops on OpenAI's limit

**When:** ingest prints `OpenAI stopped the run (429 …)`.

1. Wait for the limit to reset (the daily limit, or add credit for `insufficient_quota`).
2. `pnpm ingest` again. Vectors saved before the stop are kept, so it continues where it left off.

Until then the data stays marked as loading (`running`).

## Change the part-number rules

**When:** a part number people type doesn't find a recall that lists it.

1. Add the real example as a test in [`tests/unit/part-number.test.ts`](../tests/unit/part-number.test.ts), then change [`shared/utils/part-number.ts`](../shared/utils/part-number.ts) until `pnpm test` passes.
2. `pnpm ingest --dry-run` and check the sample keys.
3. `pnpm ingest`. Part numbers aren't part of the embedded text, so this makes no OpenAI requests.

## Change the embedding model

**When:** switching to a different OpenAI embedding model or vector size.

1. Edit `EMBEDDING_MODEL` and, if it changed, `EMBEDDING_DIMENSIONS` in [`shared/utils/embedding.ts`](../shared/utils/embedding.ts). Ingest and search both read them there, so they can't drift apart.
2. `pnpm ingest`. Every text is embedded again, because the model is part of each text's hash. If the size changed, the vector index is rebuilt.
