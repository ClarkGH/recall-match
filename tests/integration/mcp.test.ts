// /mcp through the SDK's own client, against a real Mongo + mongot and the fake OpenAI.
// Needs `docker compose up -d`.
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { MongoClient, type Db } from "mongodb";
import OpenAI from "openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embedMissing } from "../../scripts/lib/embed.ts";
import { readRecalls } from "../../scripts/lib/read-recalls.ts";
import { beginRun, collections, ensurePartIndex, ensureVectorIndex, finishRun, writeCampaigns, writeMatches } from "../../scripts/lib/store.ts";
import { matchRecalls } from "../../server/utils/match.ts";
import { createTokenLimiter, hashToken, parseTokenConfig } from "../../server/utils/mcp-access.ts";
import { handleMcpRequest, type McpDeps } from "../../server/utils/mcp.ts";
import { startFakeOpenAI, type FakeOpenAI } from "../fixtures/fake-openai.ts";

const uri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const SAMPLE = readFileSync(new URL("../fixtures/recall-sample.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const ACCORD = { make: "HONDA", model: "ACCORD", year: 2018 };
const URL_MCP = "http://localhost/mcp";
const quiet = () => {};

type ToolResult = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, unknown> };

describe("MCP endpoint", () => {
    let mongo: MongoClient;
    let db: Db;
    let fake: FakeOpenAI;
    let openai: OpenAI;
    const logs: string[] = [];

    const deps = (over: Partial<McpDeps> = {}): McpDeps => ({
        getDb: async () => db,
        getOpenAI: () => openai,
        tokens: parseTokenConfig(`tester:${hashToken("good-token")}`),
        limiter: createTokenLimiter(),
        wordsBudgetPerDay: 1000,
        allowedOrigins: [],
        log: (m) => logs.push(m),
        ...over,
    });

    async function connect(d: McpDeps, token = "good-token") {
        const client = new Client({ name: "test", version: "1.0.0" });
        await client.connect(new StreamableHTTPClientTransport(new URL(URL_MCP), {
            fetch: (url, init) => handleMcpRequest(new Request(url, init), d),
            requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }));
        return client;
    }

    const call = async (client: Client, name: string, args: Record<string, unknown>) =>
        (await client.callTool({ name, arguments: args })) as ToolResult;

    async function callsDuring(run: () => Promise<unknown>) {
        const before = fake.calls();
        await run();
        return fake.calls() - before;
    }

    beforeAll(async () => {
        fake = await startFakeOpenAI();
        openai = new OpenAI({ apiKey: "test", baseURL: fake.baseURL, maxRetries: 0 });
        mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
        await mongo.connect();
        db = mongo.db(`recall_match_mcp_test_${Date.now()}`);
        const cols = collections(db);
        async function* lines() {
            yield* SAMPLE;
        }
        const read = await readRecalls(lines());
        const runId = await beginRun(cols, new Date("2026-12-10T08:04:06Z"));
        await writeCampaigns(cols, read.campaigns.values(), runId);
        const texts = await writeMatches(cols, read.matches.values(), read.campaigns, runId);
        await embedMissing(cols, openai, runId, texts, { log: quiet });
        await ensurePartIndex(cols);
        await ensureVectorIndex(cols, { waitMs: 60_000, log: quiet });
        await finishRun(cols, runId, {});
    }, 90_000);

    afterAll(async () => {
        await db?.dropDatabase();
        await mongo?.close();
        await fake?.close();
    });

    const initialize = (headers: Record<string, string>) => handleMcpRequest(new Request(URL_MCP, {
        method: "POST",
        headers: { "content-type": "application/json", "accept": "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }),
    }), deps());

    it("refuses requests without a valid token, before any MCP handling", async () => {
        for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: "good-token" }] as Record<string, string>[]) {
            const res = await initialize(headers);
            expect(res.status).toBe(401);
            expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
        }
        await expect(connect(deps(), "wrong")).rejects.toThrow();
    });

    it("refuses browser origins, even with a good token", async () => {
        const res = await initialize({ authorization: "Bearer good-token", origin: "https://evil.example" });
        expect(res.status).toBe(403);
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("lists both tools, read-only", async () => {
        const client = await connect(deps());
        const { tools } = await client.listTools();
        expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([["match_recalls", true], ["list_vehicles", true]]);
        await client.close();
    });

    it("finds a recall by part number with no AI call, and always adds the note", async () => {
        const client = await connect(deps());
        let result: ToolResult | undefined;
        expect(await callsDuring(async () => (result = await call(client, "match_recalls", { ...ACCORD, query: "17045-T5R-A00" })))).toBe(0);
        expect(result!.structuredContent).toMatchObject({ via: "part", results: [{ campaign: "20V314000", strength: "part" }] });
        expect(result!.structuredContent!.note).toMatch(/not proof the vehicle has no recall.*nhtsa\.gov\/recalls/);
        expect(JSON.parse(result!.content[0]!.text)).toEqual(result!.structuredContent);

        const none = await call(client, "match_recalls", { ...ACCORD, query: "12345-ABC-000" });
        expect(none.structuredContent).toMatchObject({ via: "none", results: [], note: expect.stringMatching(/not proof/) as string });
        await client.close();
    });

    it("returns the page's own result for a words search, with one AI call", async () => {
        const client = await connect(deps());
        let result: ToolResult | undefined;
        expect(await callsDuring(async () => (result = await call(client, "match_recalls", { ...ACCORD, query: "engine stalls" })))).toBe(1);
        const page = await matchRecalls(db, () => openai, { vehicle: ACCORD, query: "engine stalls" }, async () => {});
        const { note, ...rest } = result!.structuredContent!;
        expect(rest).toEqual(page);
        expect(note).toBeTypeOf("string");
        await client.close();
    });

    it("points to list_vehicles for an unknown vehicle, and rejects bad input", async () => {
        const client = await connect(deps());
        const unknown = await call(client, "match_recalls", { make: "HONDA", model: "NOPE", year: 2018, query: "stalls" });
        expect(unknown).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/list_vehicles/) as string }] });
        const bad = await call(client, "match_recalls", { ...ACCORD, year: "2018", query: "stalls" });
        expect(bad.isError).toBe(true);
        await client.close();
    });

    it("stops words searches at the token's daily limit; part numbers still work", async () => {
        const client = await connect(deps({ limiter: createTokenLimiter({ wordsPerDay: 1 }) }));
        expect((await call(client, "match_recalls", { ...ACCORD, query: "engine stalls" })).isError).toBeFalsy();
        let refused: ToolResult | undefined;
        expect(await callsDuring(async () => (refused = await call(client, "match_recalls", { ...ACCORD, query: "engine stalls" })))).toBe(0);
        expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/1 plain-words searches today/) as string }] });
        expect((await call(client, "match_recalls", { ...ACCORD, query: "17045-T5R-A00" })).isError).toBeFalsy();
        await client.close();
    });

    it("stops words searches when the shared budget is spent; part numbers still work", async () => {
        const client = await connect(deps({ wordsBudgetPerDay: 0 }));
        let refused: ToolResult | undefined;
        expect(await callsDuring(async () => (refused = await call(client, "match_recalls", { ...ACCORD, query: "engine stalls" })))).toBe(0);
        expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/paused until midnight UTC/) as string }] });
        expect((await call(client, "match_recalls", { ...ACCORD, query: "17045-T5R-A00" })).isError).toBeFalsy();
        await client.close();
    });

    it("limits calls a minute per token", async () => {
        const client = await connect(deps({ limiter: createTokenLimiter({ perMinute: 2 }) }));
        await call(client, "list_vehicles", {});
        await call(client, "list_vehicles", {});
        expect(await call(client, "list_vehicles", {})).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/2 calls a minute/) as string }] });
        await client.close();
    });

    it("lists makes, models and years with no AI call", async () => {
        const client = await connect(deps());
        expect(await callsDuring(async () => {
            expect((await call(client, "list_vehicles", {})).structuredContent!.makes).toContain("HONDA");
            expect((await call(client, "list_vehicles", { make: "HONDA" })).structuredContent!.models).toEqual(["ACCORD", "CIVIC"]);
            expect((await call(client, "list_vehicles", { make: "HONDA", model: "ACCORD" })).structuredContent!.years).toEqual([2019, 2018]);
            expect((await call(client, "list_vehicles", { make: "NOPE" })).isError).toBe(true);
        })).toBe(0);
        await client.close();
    });

    it("keeps failure details out of the reply", async () => {
        const client = await connect(deps({ getDb: async () => Promise.reject(new Error("mongodb://user:pass@host")) }));
        const result = await call(client, "list_vehicles", {});
        expect(result).toMatchObject({ isError: true, content: [{ text: "Recall search is unavailable right now." }] });
        expect(logs.at(-1)).toBe("list_vehicles failed: mongodb://***@host");
        await client.close();
    });
    it("serves part numbers and the vehicle list when the OpenAI client can't be made", async () => {
        const client = await connect(deps({ getOpenAI: () => {
            throw new Error("Missing credentials");
        } }));
        expect((await call(client, "match_recalls", { ...ACCORD, query: "17045-T5R-A00" })).structuredContent).toMatchObject({ via: "part" });
        expect((await call(client, "list_vehicles", {})).isError).toBeFalsy();
        expect(await call(client, "match_recalls", { ...ACCORD, query: "engine stalls" })).toMatchObject({ isError: true, content: [{ text: "Recall search is unavailable right now." }] });
        await client.close();
    });
});
