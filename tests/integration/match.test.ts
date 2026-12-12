// matchRecalls against a real Mongo + mongot and the fake OpenAI. Needs `docker compose up -d`.
import { readFileSync } from "node:fs";
import { MongoClient, type Db } from "mongodb";
import OpenAI from "openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embeddingText } from "../../scripts/lib/embedding-text.ts";
import { embedMissing } from "../../scripts/lib/embed.ts";
import { readRecalls } from "../../scripts/lib/read-recalls.ts";
import { beginRun, collections, ensurePartIndex, ensureVectorIndex, finishRun, writeCampaigns, writeMatches } from "../../scripts/lib/store.ts";
import { BudgetSpentError, takeWordsBudget } from "../../server/utils/budget.ts";
import { DataNotReadyError, matchRecalls, MatchInputError } from "../../server/utils/match.ts";
import type { MatchResponse } from "../../shared/types/match.ts";
import { startFakeOpenAI, type FakeOpenAI } from "../fixtures/fake-openai.ts";

const uri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const SAMPLE = readFileSync(new URL("../fixtures/recall-sample.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const ACCORD = { make: "HONDA", model: "ACCORD", year: 2018 };
const CIVIC = { make: "HONDA", model: "CIVIC", year: 2018 };
const ELANTRA = { make: "HYUNDAI", model: "ELANTRA", year: 2021 };
const quiet = () => {};

describe("matchRecalls", () => {
    let client: MongoClient;
    let db: Db;
    let fake: FakeOpenAI;
    let openai: OpenAI;
    const match = (vehicle: typeof ACCORD, query: string) => matchRecalls(db, () => openai, { vehicle, query }, async () => {});

    async function callsDuring(run: () => Promise<unknown>) {
        const before = fake.calls();
        await run();
        return fake.calls() - before;
    }

    beforeAll(async () => {
        fake = await startFakeOpenAI();
        openai = new OpenAI({ apiKey: "test", baseURL: fake.baseURL, maxRetries: 0 });
        client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
        db = client.db(`recall_match_match_test_${Date.now()}`);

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
        await client?.close();
        await fake?.close();
    });

    it("finds a recall by part number, however it's typed, with no AI call", async () => {
        for (const query of ["17045-T5R-A00", "17045-t5r-a00", "17045 T5R A00"]) {
            let response: MatchResponse | undefined;
            expect(await callsDuring(async () => (response = await match(ACCORD, query)))).toBe(0);
            expect(response).toMatchObject({ via: "part", dataAsOf: "2026-12-10T08:04:06.000Z" });
            expect(response!.results.map((r) => [r.campaign, r.strength])).toEqual([["20V314000", "part"]]);
            expect(response!.results[0]!.partNumbersRaw).toContain("17045-T5R-A00");
        }
    });

    it("finds the recall for a part listed on another vehicle in the same recall", async () => {
        const { results } = await match(CIVIC, "17045-T6N-A01");
        expect(results.map((r) => r.campaign)).toEqual(["20V314000"]);
    });

    it("never returns another vehicle's recall for a part number, and makes no AI call", async () => {
        expect(await callsDuring(async () => expect(await match(ACCORD, "23220-0C301")).toMatchObject({ via: "none", results: [] }))).toBe(0);
        expect(await callsDuring(async () => expect(await match(ACCORD, "12345-ABC-000")).toMatchObject({ via: "none" }))).toBe(0);
    });

    it("falls back to words when a part number comes with words", async () => {
        const calls = await callsDuring(() => match(ACCORD, "99999-ZZZ-000 brakes squeal"));
        expect(calls).toBe(1);
    });

    it("matches words against that vehicle's recalls only", async () => {
        const camrySummary = "FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP. The low-pressure fuel pump inside the fuel tank may fail.";
        const { via, results } = await match(ACCORD, camrySummary);
        expect(via).toBe("words");
        // Same text as Toyota's recall, but a 2018 Accord is only in Honda's.
        expect(results.map((r) => r.campaign)).toEqual(["20V314000"]);
        expect(results[0]).toMatchObject({ strength: "strong", manufacturer: expect.stringMatching(/Honda/), receivedDate: "2020-05-28" });
        expect(results[0]).not.toHaveProperty("partNumbersRaw");
    });

    it("collapses two components of one recall into one result", async () => {
        const campaign = await collections(db).campaigns.findOne({ _id: "21V796000" });
        const query = embeddingText({ component: "SEAT BELTS:FRONT", summary: campaign!.summary, consequence: campaign!.consequence });
        const { results } = await match(ELANTRA, query);
        expect(results).toHaveLength(1);
        expect(new Set(results[0]!.components)).toEqual(new Set(["SEAT BELTS:FRONT", "SEAT BELTS:PRETENSIONER"]));
    });

    it("shows nothing when no recall is close", async () => {
        expect(await match(ACCORD, "qqzx vvkj wwpf")).toEqual({ dataAsOf: "2026-12-10T08:04:06.000Z", via: "none", results: [] });
    });

    it("rejects a vehicle that isn't in the data", async () => {
        await expect(match({ make: "HONDA", model: "ACCORD", year: 2030 }, "engine")).rejects.toBeInstanceOf(MatchInputError);
    });

    it("refuses while a load is running", async () => {
        const cols = collections(db);
        await cols.meta.updateOne({}, { $set: { status: "running" } });
        try {
            await expect(match(ACCORD, "17045-T5R-A00")).rejects.toBeInstanceOf(DataNotReadyError);
        } finally {
            await cols.meta.updateOne({}, { $set: { status: "complete" } });
        }
    });
    it("runs beforeEmbed only on the words path, and a refusal stops the paid call", async () => {
        let hooks = 0;
        const counting = async () => {
            hooks += 1;
        };
        await matchRecalls(db, () => openai, { vehicle: ACCORD, query: "17045-T5R-A00" }, counting);
        expect(hooks).toBe(0);
        await matchRecalls(db, () => openai, { vehicle: ACCORD, query: "engine stalls" }, counting);
        expect(hooks).toBe(1);

        const refuse = async () => {
            throw new BudgetSpentError("spent");
        };
        expect(await callsDuring(() => expect(matchRecalls(db, () => openai, { vehicle: ACCORD, query: "engine stalls" }, refuse)).rejects.toThrow(BudgetSpentError))).toBe(0);
        expect((await matchRecalls(db, () => openai, { vehicle: ACCORD, query: "17045-T5R-A00" }, refuse)).via).toBe("part");
    });

    it("counts the words budget per UTC day", async () => {
        const day = new Date("2026-12-12T23:59:00Z");
        await takeWordsBudget(db, 2, day);
        await takeWordsBudget(db, 2, day);
        await expect(takeWordsBudget(db, 2, day)).rejects.toThrow(/paused until midnight UTC/);
        await expect(takeWordsBudget(db, 2, new Date("2026-12-13T00:00:00Z"))).resolves.toBeUndefined();
    });
});
