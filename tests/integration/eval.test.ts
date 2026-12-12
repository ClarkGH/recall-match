// An eval run against a real Mongo + mongot and the fake OpenAI. Needs `docker compose up -d`.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoClient, type Db } from "mongodb";
import OpenAI from "openai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embedMissing } from "../../scripts/lib/embed.ts";
import { parseGolden, type GoldenEntry } from "../../scripts/lib/eval-metrics.ts";
import { checkLabels, readRun, runEval, writeRun } from "../../scripts/lib/eval-run.ts";
import { readRecalls } from "../../scripts/lib/read-recalls.ts";
import { beginRun, collections, ensurePartIndex, ensureVectorIndex, finishRun, writeCampaigns, writeMatches } from "../../scripts/lib/store.ts";
import { startFakeOpenAI, type FakeOpenAI } from "../fixtures/fake-openai.ts";

const uri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/?directConnection=true";
const SAMPLE = readFileSync(new URL("../fixtures/recall-sample.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const ACCORD = { make: "HONDA", model: "ACCORD", year: 2018 };
const ELANTRA = { make: "HYUNDAI", model: "ELANTRA", year: 2021 };
const CUTOFFS = { possible: 0.65, strong: 0.78 };
const quiet = () => {};

const entry = (e: Omit<GoldenEntry, "reviewed">): GoldenEntry => ({ ...e, reviewed: false });
const MINI = parseGolden({
    version: 2,
    dataAsOf: "2026-12-10",
    queries: [
        entry({ kind: "part", split: "test", vehicle: ACCORD, query: "17045-T5R-A00", relevant: { "20V314000": 2 } }),
        entry({ kind: "none", split: "test", vehicle: ACCORD, query: "12345-ABC-000", relevant: {} }),
        entry({ kind: "problem", split: "tune", vehicle: ACCORD, query: "fuel pump fails and the engine stalls", relevant: { "20V314000": 2 } }),
        entry({ kind: "none", split: "tune", vehicle: ELANTRA, query: "the sunroof leaks", relevant: {} }),
    ],
});

describe("eval run", () => {
    let client: MongoClient;
    let db: Db;
    let fake: FakeOpenAI;
    let openai: OpenAI;
    let dir: string;

    beforeAll(async () => {
        fake = await startFakeOpenAI();
        openai = new OpenAI({ apiKey: "test", baseURL: fake.baseURL, maxRetries: 0 });
        client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
        await client.connect();
        db = client.db(`recall_match_eval_test_${Date.now()}`);
        dir = await mkdtemp(join(tmpdir(), "recall-eval-"));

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
        if (dir) await rm(dir, { recursive: true, force: true });
    });

    it("passes the label check, and flags a label that doesn't cover its vehicle", async () => {
        expect(await checkLabels(db, MINI)).toEqual([]);
        const wrong = { ...MINI, queries: [{ ...MINI.queries[0]!, relevant: { "22V815000": 2 } }] };
        expect(await checkLabels(db, wrong)).toEqual(["HONDA|ACCORD|2018 :: 17045-T5R-A00: 22V815000 no longer covers this vehicle"]);
    });

    it("makes one embedding request for every words search, and grades each search", async () => {
        const calls = fake.calls();
        const inputs = fake.inputs();
        const run = await runEval(db, openai, MINI, CUTOFFS, "mini");
        expect(fake.calls() - calls).toBe(1);
        expect(fake.inputs() - inputs).toBe(2);

        expect(run).toMatchObject({ label: "mini", dataAsOf: "2026-12-10T08:04:06.000Z", goldenVersion: 2, unreviewed: 4, cutoffs: CUTOFFS });
        expect(run.queries.map((q) => [q.via, q.metrics])).toEqual([
            ["part", { exact: true }],
            ["none", { quiet: true }],
            ["words", expect.objectContaining({ hit3: true })],
            ["words", { quiet: expect.any(Boolean) as boolean }],
        ]);
        // The Accord has one recall in the fixture: the words search ranks all of it.
        expect(run.queries[2]!.ranked.map((r) => r.campaign)).toEqual(["20V314000"]);
        expect(run.summary.test).toMatchObject({ part: 1, exact: 1, none: 1, quiet: 1 });
    });

    it("saves a run that reads back the same, and never overwrites one", async () => {
        const run = await runEval(db, openai, MINI, CUTOFFS, "roundtrip");
        const path = await writeRun(dir, run);
        expect(path).toMatch(/\d{4}-\d{2}-\d{2}-roundtrip\.json$/);
        expect(await readRun(path)).toEqual(run);
        await expect(writeRun(dir, run)).rejects.toThrow(/EEXIST/);
    });

    it("refuses a label that would make an odd file name", async () => {
        await expect(runEval(db, openai, MINI, CUTOFFS, "../up")).rejects.toThrow(/Bad label/);
    });
});
