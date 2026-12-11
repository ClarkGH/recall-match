// Ingest writes against a real Mongo + mongot. Needs `docker compose up -d`.
// Uses a throwaway database, dropped afterwards. Override with TEST_MONGODB_URI.
import { readFileSync } from "node:fs";
import { MongoClient, type Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRecalls } from "../../scripts/lib/read-recalls.ts";
import {
    beginRun, collections, countMissingVectors, ensurePartIndex, ensureVectorIndex, finishRun,
    IncompleteRunError, readMeta, writeCampaigns, writeMatches, type Collections,
} from "../../scripts/lib/store.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, MATCHES_VECTOR_INDEX } from "../../shared/utils/embedding.ts";

const uri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const SAMPLE = readFileSync(new URL("../fixtures/recall-sample.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const SUMMARY = 19;
const PART_NUMBERS = 26;
const quiet = () => {};

async function* linesOf(lines: string[]) {
    yield* lines;
}

function editLines(campaign: string, field: number, value: string) {
    return SAMPLE.map((line) => {
        const fields = line.split("\t");
        if (fields[1] === campaign) fields[field] = value;
        return fields.join("\t");
    });
}

async function ingest(cols: Collections, lines: string[]) {
    const read = await readRecalls(linesOf(lines));
    const runId = await beginRun(cols, new Date("2026-12-10T08:04:06Z"));
    await writeCampaigns(cols, read.campaigns.values(), runId);
    const texts = await writeMatches(cols, read.matches.values(), read.campaigns, runId);
    return { runId, texts };
}

// Stands in for step 6's embedding.
async function fillVectors({ matches }: Collections) {
    await matches.updateMany(
        { embedding: { $exists: false } },
        { $set: { embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i % 7) / 7 + 0.01), embeddingModel: EMBEDDING_MODEL } },
    );
}

describe("ingest store", () => {
    let client: MongoClient;
    let db: Db;
    let cols: Collections;

    beforeAll(async () => {
        client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
        db = client.db(`recall_match_test_${Date.now()}`);
        cols = collections(db);
    });

    afterAll(async () => {
        await db?.dropDatabase();
        await client?.close();
    });

    it("writes one doc per campaign and per search unit, and stays running without vectors", async () => {
        const { runId, texts } = await ingest(cols, SAMPLE);
        expect(await cols.campaigns.countDocuments()).toBe(4);
        expect(await cols.matches.countDocuments()).toBe(5);
        // Honda's and Toyota's recalls are the same Denso pump: one text once the vehicle sentence is gone.
        expect(texts.size).toBe(4);
        const honda = await cols.matches.findOne({ campaign: "20V314000" });
        const toyota = await cols.matches.findOne({ campaign: "20V682000" });
        expect(honda?.textHash).toBe(toyota?.textHash);

        const pump = await cols.matches.findOne({ _id: "20V314000:FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP" });
        expect(pump?.vehicleKeys).toEqual(expect.arrayContaining(["HONDA|ACCORD|2018", "HONDA|CIVIC|2019"]));
        expect(pump?.partKeys).toEqual(expect.arrayContaining(["17045T5RA00", "17045T7XA01"]));
        expect(pump?.partNumbersRaw).toContain("17045-T7W-A00 (2WD) / 17045-T7X-A01 (AWD)");

        const jetta = await cols.matches.findOne({ campaign: "22V815000" });
        expect(jetta?.partKeys).toContain("5Q0614517DS");

        const campaign = await cols.campaigns.findOne({ _id: "20V314000" });
        expect(campaign?.receivedDate).toEqual(new Date("2020-05-28T00:00:00Z"));
        expect(campaign?.doNotDrive).toBe(false);

        expect((await readMeta(cols))?.status).toBe("running");
        await expect(finishRun(cols, runId, {})).rejects.toBeInstanceOf(IncompleteRunError);
        expect((await readMeta(cols))?.status).toBe("running");
    });

    it("completes once every doc has a vector", async () => {
        const runId = (await readMeta(cols))!.runId;
        await fillVectors(cols);
        expect(await finishRun(cols, runId, { matches: 5 })).toEqual({ removedMatches: 0, removedCampaigns: 0 });
        const meta = await readMeta(cols);
        expect(meta).toMatchObject({ status: "complete", counts: { matches: 5, removedMatches: 0 } });
        expect(meta?.dataAsOf).toEqual(new Date("2026-12-10T08:04:06Z"));
    });

    it("keeps vectors when the text is unchanged", async () => {
        const { runId } = await ingest(cols, SAMPLE);
        expect((await readMeta(cols))?.status).toBe("running");
        expect(await countMissingVectors(cols, runId)).toBe(0);
        await finishRun(cols, runId, {});
    });

    it("drops only the vectors whose text changed", async () => {
        const { runId } = await ingest(cols, editLines("21V796000", SUMMARY, "Hyundai is recalling certain 2021 Elantra vehicles. The belt may not lock."));
        expect(await countMissingVectors(cols, runId)).toBe(2);
        const changed = await cols.matches.find({ embedding: { $exists: false } }).map((m) => m.campaign).toArray();
        expect(new Set(changed)).toEqual(new Set(["21V796000"]));
        await fillVectors(cols);
        await finishRun(cols, runId, {});
    });

    it("removes a campaign that left the file", async () => {
        const { runId } = await ingest(cols, SAMPLE.filter((line) => line.split("\t")[1] !== "22V815000"));
        await fillVectors(cols);
        expect(await finishRun(cols, runId, {})).toEqual({ removedMatches: 1, removedCampaigns: 1 });
        expect(await cols.campaigns.findOne({ _id: "22V815000" })).toBeNull();
        expect(await cols.matches.countDocuments({ campaign: "22V815000" })).toBe(0);
    });

    it("refuses to finish a run that a newer run replaced", async () => {
        const older = await ingest(cols, SAMPLE);
        const newer = await ingest(cols, SAMPLE);
        await fillVectors(cols);
        await expect(finishRun(cols, older.runId, {})).rejects.toThrow(/not the latest run/);
        await finishRun(cols, newer.runId, {});
    });

    it("stores text that starts with $ as text", async () => {
        const { runId } = await ingest(cols, editLines("20V682000", PART_NUMBERS, "$where: 23220-0C301"));
        const camry = await cols.matches.findOne({ campaign: "20V682000" });
        expect(camry?.partNumbersRaw).toEqual(["$where: 23220-0C301"]);
        expect(camry?.partKeys).toEqual(["232200C301"]);
        await fillVectors(cols);
        await finishRun(cols, runId, {});
    });

    it("indexes part keys, and vector search filters by vehicle", async () => {
        await ensurePartIndex(cols);
        expect(await cols.matches.indexExists("partKeys")).toBe(true);

        await ensureVectorIndex(cols, { waitMs: 60_000, log: quiet });
        const hits = await cols.matches.aggregate<{ campaign: string }>([
            {
                $vectorSearch: {
                    index: MATCHES_VECTOR_INDEX,
                    path: "embedding",
                    queryVector: Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i % 7) / 7 + 0.01),
                    numCandidates: 50,
                    limit: 10,
                    filter: { vehicleKeys: { $in: ["TOYOTA|CAMRY|2019"] } },
                },
            },
            { $project: { campaign: 1 } },
        ]).toArray();
        expect(hits.map((h) => h.campaign)).toEqual(["20V682000"]);
    }, 90_000);
});
