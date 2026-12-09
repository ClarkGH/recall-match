# Recall match

Tell it your car and a part number, or describe a problem in plain words, and it finds the NHTSA safety recalls that match. It uses NHTSA's public recall data. A missed match never means your car has no recall: always check your VIN at [nhtsa.gov/recalls](https://www.nhtsa.gov/recalls).

**Status:** in progress. Only the project skeleton exists so far.

## Stack

Nuxt 4, MongoDB Atlas vector search, OpenAI embeddings. The search and tooling build on [VectorRAGNuxt](https://github.com/ClarkGH/VectorRAGNuxt) [VERIFY repo URL].

## Run it

```sh
pnpm install
docker compose up -d      # local MongoDB with vector search
cp .env.example .env      # then add your OpenAI key
pnpm dev
```

## Checks

| Command | Runs |
|---|---|
| `pnpm check` | Lint, typecheck, unit tests |
| `pnpm test:integration` | Tests against local Mongo (needs `docker compose up -d`) |

## Docs

- [docs/specs/ingest.md](docs/specs/ingest.md): loading the recall data
