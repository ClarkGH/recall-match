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

## Deploy

**When:** first deploy, or after a new load. Not run yet: the app isn't hosted ([hosting-plan.md](hosting-plan.md)). The app runs on Google Cloud Run (one container, scales to zero) against a MongoDB Atlas Free cluster. Why these: [specs/mcp.md](specs/mcp.md#deploy-5b-cuttable).

The data is copied from local Mongo, so a deploy makes no OpenAI requests. It's about 250 MB of the Free cluster's 0.5 GB.

### 1. Atlas

1. Create a Free cluster on Google Cloud, near the Cloud Run region (Iowa for `us-central1`), and a database user.
2. Copy the data. The URI ends in `/recall_match`:

   ```sh
   docker compose exec -T -e ATLAS_URI="<atlas uri>" mongo sh -c \
     'mongodump --archive --db recall_match --excludeCollection usage | mongorestore --archive --drop --uri "$ATLAS_URI"'
   ```

3. `NUXT_MONGODB_URI="<atlas uri>" pnpm db:indexes`. Waits until the vector index is ready.
4. `NUXT_MONGODB_URI="<atlas uri>" pnpm eval run --label atlas`, then `pnpm eval compare` against the latest local run. The rankings should match, apart from tiny drift.

### 2. Cloud Run

Secrets live in Secret Manager, never in the image (`.dockerignore` leaves `.env` out).

```sh
printf '%s' "<atlas uri>"   | gcloud secrets create recall-mongodb-uri --data-file=-
printf '%s' "<openai key>"  | gcloud secrets create recall-openai-key --data-file=-
printf '%s' "<token lines>" | gcloud secrets create recall-mcp-tokens --data-file=-

gcloud run deploy recall-match --source . --region us-central1 \
  --allow-unauthenticated --max-instances 1 --min-instances 0 --memory 512Mi \
  --set-secrets NUXT_MONGODB_URI=recall-mongodb-uri:latest,NUXT_OPENAI_KEY=recall-openai-key:latest,NUXT_MCP_TOKENS=recall-mcp-tokens:latest
```

Then allow the service's own host name, which the deploy prints:

```sh
gcloud run services update recall-match --region us-central1 --update-env-vars NUXT_PUBLIC_HOSTS=<host>
```

**Why one instance:** per-token limits are counted in memory. The daily budget is in Mongo, so it holds either way.

### 3. Check

- The page and `/evals` load at `https://<host>`.
- `/mcp` without a token: 401. With one, from another machine: `claude mcp add --transport http recall-match https://<host>/mcp --header "Authorization: Bearer <token>"`, then ask it about a 2018 Honda Accord fuel pump recall.

**Changing tokens later:** add a new version of `recall-mcp-tokens` and redeploy (`gcloud run deploy` with the same flags).
