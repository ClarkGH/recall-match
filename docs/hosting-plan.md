# Hosting plan

Recall match runs on one laptop today and isn't hosted, on purpose. A public copy would mean paying for and looking after cloud accounts for a portfolio project. This page shows how it would be hosted and how much work is left. Most of that work is already done.

## How it would run

```
browser / AI assistant
        │  HTTPS
        ▼
Google Cloud Run: one container, scales to zero
  ├─ /         search page
  ├─ /evals    eval viewer (built ahead of time, needs no database)
  └─ /mcp      MCP endpoint (token required)
        │                        │ plain-words searches only
        ▼                        ▼
MongoDB Atlas Free cluster   OpenAI embeddings
(recalls + vectors, ~250 MB)
```

| Choice | Why |
|---|---|
| Cloud Run, one container | The app is one Nuxt server. Scaling to zero costs nothing when nobody is using it. |
| At most one instance | MCP per-token limits are counted in memory. The daily OpenAI budget is stored in the database, so it holds either way. |
| Atlas Free cluster | Vector search on the same database the app already uses locally. The data fits in its 0.5 GB. |
| Copy the data, don't reload it | Every recall's embedding is already computed locally, so hosting makes no OpenAI requests. |
| Secrets in Secret Manager | The database address, OpenAI key and MCP token list never go into the image or the repo. |

## What's protected

- **MCP:** every call needs a named token. The server keeps only hashes of the tokens. Each token gets 10 calls a minute and 100 plain-words searches a day.
- **OpenAI spend:** plain-words searches across the whole site share a daily budget (300 by default). Part-number searches never call OpenAI.
- **Host check:** the app answers only to its own host names.
- **Database user:** can read and write the app's one database and nothing else.

## Done

Each of these is built and tested locally.

| Piece | Where |
|---|---|
| Container image (built and smoke-tested: page, `/evals`, part search, MCP with and without a token, unknown host) | `Dockerfile` |
| Host names set through config, not code | `NUXT_PUBLIC_HOSTS`, [specs/match.md](specs/match.md) R6 |
| Database indexes created by a script, not by hand | `pnpm db:indexes` |
| Tokens, limits and the daily budget | [specs/mcp.md](specs/mcp.md) |
| Step-by-step commands | [runbook.md#deploy](runbook.md#deploy) |

## Left

About half a day, nearly all of it account setup and running commands that are already written. The cloud commands haven't been run yet.

| Step | Estimate |
|---|---|
| Create Google Cloud (with billing and a spending alert) and Atlas accounts | 30–60 min |
| Copy the data to Atlas and build its indexes | 15 min |
| Run the eval against Atlas and compare it with the local run | 15 min |
| Store secrets, deploy, set the host name | 30–60 min |
| Check the page, `/evals` and `/mcp` from another machine | 15 min |

**Risks**

| Risk | If it happens |
|---|---|
| The Free cluster doesn't allow exact vector search (Atlas's docs don't say) | Switch the hosted search to approximate search and run the eval again. About an hour. The eval step above catches this. |
| A `gcloud` flag differs from the runbook | Fix the runbook while deploying. Minutes. |

## Running costs

About $0 a month at hobby traffic:
- Cloud Run's free tier covers far more requests than a demo gets.
- The Atlas Free cluster costs nothing.
- An embedding for a search of a few words costs a tiny fraction of a cent, and the daily budget caps the total.

**Upkeep:**
- A Free cluster pauses after 30 days with no connections.
- New recall data means a local re-ingest, then copying the data and redeploying.

## Later, at real scale

- Per-token limits in the database or a cache, so the app can run on more than one instance.
- A scheduled re-ingest, so the data stays fresh without anyone doing it by hand.
- OAuth for MCP instead of hand-issued tokens.
