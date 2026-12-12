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

## Measure search quality

**When:** after a new load, a golden-set change, or before changing the cut-offs. Rules and metrics: [specs/eval.md](specs/eval.md).

1. `pnpm eval check` (free). Every golden label must still cover its vehicle.
2. `pnpm eval run --label <name>` (one embedding request). Saves `eval/runs/<date>-<name>.json`.
3. To try other cut-offs: `pnpm eval tune <run>` (free), then `pnpm eval run` with the printed `--possible` and `--strong`.
4. `pnpm eval compare <old> <new>`. Change `shared/utils/match-strength.ts` only if it says to adopt.
5. `pnpm eval campaigns` (free) so the `/evals` page has names for any new campaign ids. Commit the run and `eval/campaigns.json`.

Saved runs are never overwritten; pick a new label.

## MCP tokens

**When:** giving someone access to the `/mcp` endpoint, or taking it away. Rules: [specs/mcp.md](specs/mcp.md).

1. `pnpm mcp:token <name>`. It prints the token once, and a `name:hash` line.
2. Add the line to `NUXT_MCP_TOKENS` (comma-separated), restart the server, and give them the token.
3. To revoke: delete the line and restart. The server never stores the token itself, so a lost token can't be recovered, only replaced.

Connect Claude Code to a local server:

```sh
claude mcp add --transport http recall-match http://localhost:3000/mcp --header "Authorization: Bearer <token>"
```

## If plain-words search says it's paused

**When:** the page or a tool says today's budget is used up. Part-number searches still work, and it resets at midnight UTC. To change the cap, set `NUXT_WORDS_BUDGET_PER_DAY` and restart. Today's count is the `words:<date>` doc in the `usage` collection.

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
