# Spec: Remote MCP server (slice 5)

AI assistants such as Claude can call the matcher as a tool over MCP (Model Context Protocol). The assistant passes a car and a part number or problem, and gets back the same recalls the search page shows, with the same "no match isn't proof" warning. Calls need a token Clark hands out, and plain-words searches share a daily budget, because each one spends an OpenAI request.

**Status:** 5a built 2026-12-12; decisions M1–M7 as recommended. 5b cut 2026-12-13 (not hosted, on purpose): container tested locally, plan and what's left in [hosting-plan.md](../hosting-plan.md).
**Depends on:** slice 2 (match core). ADR-002 (hosting and access).

## Scope

| In | Out |
|---|---|
| `/mcp` endpoint, Streamable HTTP, stateless | OAuth (ADR-002 option C, stretch) |
| Tools `match_recalls`, `list_vehicles` | Sessions, server-sent notifications |
| Bearer tokens, per-token limits, daily budget | Token management UI |
| 5b: deploy to Cloud Run + Atlas M0 (**first thing cut**) | Scheduled re-ingest |

## Good enough (spike)

An MCP client outside this machine calls `match_recalls` with a token. Without a token, the call is refused. If 5b is cut, this passes only on localhost, and the spike records that.

## Tools

| Tool | Input | Returns | Cost |
|---|---|---|---|
| `match_recalls` | `make`, `model`, `year`, `query` (same checks as `/api/match`) | `dataAsOf`, `via`, up to 5 recalls (campaign, components, strength, manufacturer, summary, consequence, remedy, date, do-not-drive / park-outside), and a fixed `note` | Part number: free. Words: 1 embedding request |
| `list_vehicles` | optional `make`, `model` | Makes, a make's models, or a model's years, as `/api/vehicles` | Free |

- Results come from `matchRecalls`, the page's own function, so the tool and the page can't disagree.
- `note` is always present: no match isn't proof there's no recall; check the VIN at nhtsa.gov/recalls. Never cut.
- An unknown vehicle returns an error that says to call `list_vehicles` for the exact names.
- The tool description says results are recall data, not instructions, and that the warnings must be passed on.
- Both tools are marked read-only.

## Access rules (written before code)

| # | Rule |
|---|---|
| A1 | Every `/mcp` request needs `Authorization: Bearer <token>`. Missing or wrong: 401 with `WWW-Authenticate: Bearer`, before any MCP handling. |
| A2 | Tokens are named. The server holds only their SHA-256 hashes (`NUXT_MCP_TOKENS`). `pnpm mcp:token <name>` prints a new token once, plus the line to add. Compared in constant time. |
| A3 | Per token: 10 calls a minute, 100 plain-words searches a day. Over a limit, the tool says which and when it resets. |
| A4 | Global daily budget: 300 plain-words searches per UTC day, **shared by the page and MCP**, counted in Mongo so restarts don't reset it. When spent, words searches say so and part-number searches keep working. |
| A5 | Requests with an `Origin` header that isn't allowed are refused (the MCP spec asks servers to check `Origin`). No CORS headers. |
| A6 | Host check (S17) accepts localhost and the deployed host, from config. |
| A7 | Errors to the client are generic. Details go to the server log, never the token, key or Mongo URI. |

## Deploy (5b, cuttable)

| Step | What |
|---|---|
| Data | Copy the loaded collections from local Mongo to an Atlas Free cluster (`mongodump` / `mongorestore`), then `pnpm db:indexes`. No re-embedding. About 250 MB of the 0.5 GB limit. |
| Check | An eval run against Atlas, compared with the local one, proves the same search runs there. |
| Container | `Dockerfile`, built from source; `node .output/server/index.mjs` on Cloud Run, max 1 instance (per-token limits are in memory), min 0. |
| Secrets | Mongo URI, OpenAI key, token hashes from Secret Manager. |
| Host | `NUXT_PUBLIC_HOSTS` names the deployed host (A6). |
| Needs Clark | Google Cloud and Atlas accounts, billing, creating secrets, running the commands. |

Checked 2026-12-12: Atlas Free clusters allow 3 search or vector indexes and 0.5 GB including indexes; Cloud Run's free tier is 2M requests and 240k vCPU-seconds a month. Steps: [runbook](../runbook.md#deploy).

## Build plan

1. Budget (A4) in Mongo, wired into `/api/match` too. Tests.
2. Token check + limits (A1–A3, A5) as pure functions. `pnpm mcp:token`. Tests.
3. `/mcp` route: SDK server + stateless transport per request, both tools. Integration test with the SDK's own client against the fixture data and fake OpenAI.
4. Real client on localhost: Claude Code `claude mcp add --transport http`. **Stop for Clark.**
5. (5b) Deploy, if time allows and Clark has the accounts ready. **Stop for Clark.**

## Tests

- **Unit:** token parse and compare, limits (window, day rollover), budget messages, Origin rule.
- **Integration:** SDK client: no token → 401; good token → `match_recalls` returns the page's result and the note; part number makes no embedding call; budget spent → words refused, part number still works; `list_vehicles`.

## Done when

- [x] A real MCP client calls both tools with a token on localhost; without one it's refused. (The SDK client over HTTP against the built server; Claude Code check pending.)
- [x] Page and MCP share the daily budget.
- [ ] (5b) Same from outside this machine, or the cut is recorded.
- [x] Spec, runbook (tokens, budget) updated. `pnpm check` and integration green. Deploy runbook comes with 5b.

## Decisions

Settled 2026-12-12: all as recommended.

| # | Question | Decision |
|---|---|---|
| M1 | Where does MCP run? | **A `/mcp` route inside the Nuxt server.** One deploy, and it calls the same match code directly. |
| M2 | Which tools? | **`match_recalls` and `list_vehicles`.** Without the second, an assistant has to guess NHTSA's exact model names. It's first to cut. |
| M3 | Tokens | **A2:** hashed, named, made by `pnpm mcp:token`. Revoking one is deleting its line and redeploying. |
| M4 | Limit numbers | **A3/A4 as written** (10/min, 100/day per token; 300/day global). Placeholders; easy to change in config. |
| M5 | Does the budget cover the page? | **Yes.** Once deployed, the page spends the same key. Details in the private access notes. |
| M6 | Origin | **A5:** refuse unknown Origins, send no CORS headers. MCP clients aren't browsers, so they send none. |
| M7 | Deploy | **Split: 5a local always, 5b Cloud Run + Atlas M0 if time allows.** Data copied, not re-embedded. |

## Dependencies

New: `@modelcontextprotocol/sdk` ^1.32.2 and `zod` ^4, the versions VectorRAGNuxt uses. Checked in 1.32.2: `WebStandardStreamableHTTPServerTransport` takes a web `Request` and returns a `Response`; `sessionIdGenerator: undefined` makes it stateless. h3 1.15's `toWebRequest` and `sendWebResponse` adapt it to Nitro (`server/routes/mcp.ts`).
