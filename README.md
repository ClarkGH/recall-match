# Recall match

Tell it your car and a part number, or describe a problem in plain words, and it finds the NHTSA safety recalls that match. It uses NHTSA's public recall data. A missed match never means your car has no recall: always check your VIN at [nhtsa.gov/recalls](https://www.nhtsa.gov/recalls).

**Status:** in progress. The search page, the eval viewer (`/evals`) and an MCP endpoint for AI assistants (`/mcp`) work locally. Not hosted, on purpose: see [the hosting plan](docs/hosting-plan.md) for how it would be and what's left.

## Stack

Nuxt 4, MongoDB Atlas vector search, OpenAI embeddings. The search and tooling build on [VectorRAGNuxt](https://github.com/ClarkGH/VectorRAGNuxt).

## Run it

```sh
pnpm install
docker compose up -d      # local MongoDB with vector search
cp .env.example .env      # then add your OpenAI key
pnpm ingest:download      # NHTSA's recall file
pnpm ingest               # load it (about 100 OpenAI embedding requests the first time)
pnpm dev
```

Then open http://localhost:3000. MCP access needs a token: see [the runbook](docs/runbook.md#mcp-tokens).

## Checks

| Command | Runs |
|---|---|
| `pnpm check` | Lint, typecheck, unit tests |
| `pnpm test:integration` | Tests against local Mongo (needs `docker compose up -d`) |

## Docs

- [docs/runbook.md](docs/runbook.md): loading data, measuring quality, MCP tokens, deploying
- [docs/specs/ingest.md](docs/specs/ingest.md): loading the recall data
- [docs/specs/match.md](docs/specs/match.md): the matcher and the search page
- [docs/specs/eval.md](docs/specs/eval.md): measuring match quality
- [docs/specs/viewer.md](docs/specs/viewer.md): the `/evals` page
- [docs/specs/mcp.md](docs/specs/mcp.md): the MCP endpoint, its access rules and the deploy plan
- [docs/hosting-plan.md](docs/hosting-plan.md): how it would be hosted, and what's left
