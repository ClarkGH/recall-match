// Embedding against a real Mongo and the fake OpenAI. Needs `docker compose up -d`.
import { readFileSync } from "node:fs";
import { MongoClient, type Db } from "mongodb";
import OpenAI from "openai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { embedMissing, EmbeddingStoppedError } from "../../scripts/lib/embed.ts";
import { readRecalls } from "../../scripts/lib/read-recalls.ts";
import { beginRun, collections, countMissingVectors, finishRun, readMeta, writeCampaigns, writeMatches, type Collections } from "../../scripts/lib/store.ts";
import { EMBEDDING_MODEL } from "../../shared/utils/embedding.ts";
import { fakeVector, startFakeOpenAI, type FakeOpenAI } from "../fixtures/fake-openai.ts";

const uri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const SAMPLE = readFileSync(new URL("../fixtures/recall-sample.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const SUMMARY = 19;
const quiet = () => {};

const without = (campaign: string) => SAMPLE.filter((line) => line.split("\t")[1] !== campaign);
function withSummary(campaign: string, summary: string) {
    return SAMPLE.map((line) => {
        const fields = line.split("\t");
        if (fields[1] === campaign) fields[SUMMARY] = summary;
        return fields.join("\t");
    });
}

describe("embedMissing", () => {
    let client: MongoClient;
    let db: Db;
    let cols: Collections;
    let fake: FakeOpenAI;
    let openai: OpenAI;

    async function ingest(lines: string[], batchSize = 100) {
        async function* source() {
            yield* lines;
        }
        const read = await readRecalls(source());
        const runId = await beginRun(cols, new Date("2026-12-10T08:04:06Z"));
        await writeCampaigns(cols, read.campaigns.values(), runId);
        const texts = await writeMatches(cols, read.matches.values(), read.campaigns, runId);
        const before = { calls: fake.calls(), inputs: fake.inputs() };
        const summary = await embedMissing(cols, openai, runId, texts, { batchSize, log: quiet });
        await finishRun(cols, runId, {});
        return { summary, calls: fake.calls() - before.calls, inputs: fake.inputs() - before.inputs, runId };
    }

    beforeAll(async () => {
        fake = await startFakeOpenAI();
        openai = new OpenAI({ apiKey: "test", baseURL: fake.baseURL, maxRetries: 0 });
        client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
    });

    beforeEach(async () => {
        await db?.dropDatabase();
        db = client.db(`recall_match_embed_test_${Date.now()}`);
        cols = collections(db);
        fake.failWith(null);
    });

    afterAll(async () => {
        await db?.dropDatabase();
        await client?.close();
        await fake?.close();
    });

    it("embeds each unique text once, in batches", async () => {
        const { summary, calls, inputs } = await ingest(SAMPLE, 3);
        // 5 search docs, 4 texts: Honda's and Toyota's pump recalls share one.
        expect(inputs).toBe(4);
        expect(calls).toBe(2);
        expect(summary).toMatchObject({ hashes: 4, copied: 0, embedded: 4 });

        const honda = await cols.matches.findOne({ campaign: "20V314000" });
        expect(honda?.embeddingModel).toBe(EMBEDDING_MODEL);
        expect(honda?.embedding).toEqual((await cols.matches.findOne({ campaign: "20V682000" }))?.embedding);
        expect((await readMeta(cols))?.status).toBe("complete");
    });

    it("makes no calls when nothing changed", async () => {
        await ingest(SAMPLE);
        const { calls, summary } = await ingest(SAMPLE);
        expect(calls).toBe(0);
        expect(summary).toMatchObject({ hashes: 0, embedded: 0 });
    });

    it("re-embeds only the text that changed", async () => {
        await ingest(SAMPLE);
        const hondaBefore = (await cols.matches.findOne({ campaign: "20V314000" }))?.embedding;
        const changed = "Volkswagen is recalling certain 2019-2020 Jetta vehicles. The tire pressure light may not turn on.";
        const { inputs } = await ingest(withSummary("22V815000", changed));
        expect(inputs).toBe(1);

        const jetta = await cols.matches.findOne({ campaign: "22V815000" });
        const consequence = (await cols.campaigns.findOne({ _id: "22V815000" }))!.consequence;
        expect(jetta?.embedding).toEqual(fakeVector(`TIRES:PRESSURE MONITORING AND REGULATING SYSTEMS. The tire pressure light may not turn on. ${consequence}`));
        expect((await cols.matches.findOne({ campaign: "20V314000" }))?.embedding).toEqual(hondaBefore);
    });

    it("copies a vector from an earlier run's doc with the same text", async () => {
        await ingest(without("20V682000"));
        await ingest(SAMPLE.filter((line) => line.split("\t")[1] === "20V314000"));
        // Toyota's recall comes back; its text matches Honda's stored doc.
        const { inputs, summary } = await ingest(SAMPLE);
        expect(summary.copied).toBe(1);
        expect(inputs).toBe(3); // the Elantra and Jetta texts went with their deleted docs
    });

    it("stops cleanly on a quota error and resumes on the next run", async () => {
        fake.failWith({ afterCalls: fake.calls() + 2, status: 429, code: "insufficient_quota", message: "You exceeded your current quota" });
        await expect(ingest(SAMPLE, 1)).rejects.toBeInstanceOf(EmbeddingStoppedError);
        expect((await readMeta(cols))?.status).toBe("running");
        expect(await cols.matches.countDocuments({ embedding: { $exists: false } })).toBeGreaterThan(0);

        fake.failWith(null);
        const { inputs } = await ingest(SAMPLE, 1);
        expect(inputs).toBe(2);
        expect((await readMeta(cols))?.status).toBe("complete");
        expect(await cols.matches.countDocuments({ embedding: { $exists: false } })).toBe(0);
    });

    it("rethrows errors that are not a quota stop", async () => {
        fake.failWith({ afterCalls: fake.calls(), status: 400, message: "bad input" });
        await expect(ingest(SAMPLE)).rejects.toBeInstanceOf(OpenAI.BadRequestError);
    });

    it("leaves a run unfinished while any doc lacks a vector", async () => {
        fake.failWith({ afterCalls: fake.calls(), status: 429, message: "Rate limit reached: requests per day (RPD)" });
        await expect(ingest(SAMPLE)).rejects.toBeInstanceOf(EmbeddingStoppedError);
        const runId = (await readMeta(cols))!.runId;
        expect(await countMissingVectors(cols, runId)).toBe(5);
    });
});
