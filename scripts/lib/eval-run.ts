// The eval's I/O: label check and runs against the loaded data (docs/specs/eval.md).
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "mongodb";
import type OpenAI from "openai";
import { DataNotReadyError, isOnlyPartNumber, rankCampaigns, searchRecalls } from "../../server/utils/match.ts";
import { getVehicleCatalog } from "../../server/utils/vehicles.ts";
import type { CampaignNames, RunFile } from "../../shared/types/eval.ts";
import { parseRunFile } from "../../shared/utils/eval-compare.ts";
import { EMBEDDING_MODEL, embedTexts } from "../../shared/utils/embedding.ts";
import type { Cutoffs } from "../../shared/utils/match-strength.ts";
import { readIngestMeta, recallCollections } from "../../shared/utils/recall-db.ts";
import { vehicleKey } from "../../shared/utils/vehicle-key.ts";
import { labelProblems, scoreQuery, summarize, type GoldenSet } from "./eval-metrics.ts";

async function completeMeta(db: Db) {
    const meta = await readIngestMeta(recallCollections(db));
    if (meta?.status !== "complete") throw new DataNotReadyError("No complete load; run pnpm ingest first");
    return meta;
}

export async function checkLabels(db: Db, golden: GoldenSet) {
    const meta = await completeMeta(db);
    const catalog = await getVehicleCatalog(db, meta.runId);
    const cols = recallCollections(db);
    const covered = new Map<string, Set<string>>();
    for (const key of new Set(golden.queries.map((q) => vehicleKey(q.vehicle)))) {
        covered.set(key, new Set(await cols.matches.distinct("campaign", { vehicleKeys: key })));
    }
    return labelProblems(golden, (key) => catalog.has(key), (key) => covered.get(key) ?? new Set());
}

export const RUN_LABEL = /^[a-z0-9][a-z0-9-]{0,39}$/;

// One embedding request for every search that could reach the words path.
export async function runEval(db: Db, openai: OpenAI, golden: GoldenSet, cutoffs: Cutoffs, label: string): Promise<RunFile> {
    if (!RUN_LABEL.test(label)) throw new Error(`Bad label "${label}": lowercase letters, numbers and dashes, up to 40`);
    const meta = await completeMeta(db);
    const wordQueries = [...new Set(golden.queries.map((q) => q.query).filter((q) => !isOnlyPartNumber(q)))];
    const vectors = new Map<string, number[]>();
    if (wordQueries.length) {
        const embedded = await embedTexts(openai, wordQueries);
        if (embedded.length !== wordQueries.length) throw new Error("Embedding API returned the wrong number of vectors");
        wordQueries.forEach((q, i) => vectors.set(q, embedded[i]!));
    }

    const queries = [];
    for (const entry of golden.queries) {
        const { via, docs } = await searchRecalls(db, { vehicle: entry.vehicle, query: entry.query }, async (query) => {
            const vector = vectors.get(query);
            if (!vector) throw new Error(`No pre-made vector for "${query}"`);
            return vector;
        });
        queries.push(scoreQuery(entry, via, rankCampaigns(docs), cutoffs));
    }
    return {
        format: 1,
        label,
        ranAt: new Date().toISOString(),
        dataAsOf: meta.dataAsOf.toISOString(),
        embeddingModel: EMBEDDING_MODEL,
        goldenVersion: golden.version,
        unreviewed: golden.queries.filter((q) => !q.reviewed).length,
        cutoffs,
        queries,
        summary: { test: summarize(queries, "test"), tune: summarize(queries, "tune") },
    };
}

export const runFileName = (run: Pick<RunFile, "ranAt" | "label">) => `${run.ranAt.slice(0, 10)}-${run.label}.json`;

// "wx": a saved run is a record of what was measured; never overwrite one.
export async function writeRun(dir: string, run: RunFile) {
    const path = join(dir, runFileName(run));
    await writeFile(path, `${JSON.stringify(run, null, 2)}\n`, { flag: "wx" });
    return path;
}

export async function readRun(path: string): Promise<RunFile> {
    return parseRunFile(JSON.parse(await readFile(path, "utf8")), path);
}

export async function readRuns(dir: string) {
    const names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort();
    return Promise.all(names.map((n) => readRun(join(dir, n))));
}

// Every campaign id a run mentions, labeled or ranked. Ids gone from the data are left out.
export async function campaignNames(db: Db, runs: RunFile[]): Promise<CampaignNames> {
    const meta = await completeMeta(db);
    const ids = [...new Set(runs.flatMap((r) => r.queries.flatMap((q) => [...Object.keys(q.expected), ...q.ranked.map((x) => x.campaign)])))].sort();
    const cols = recallCollections(db);
    const docs = await cols.campaigns.find({ _id: { $in: ids } }, { projection: { manufacturer: 1 } }).toArray();
    const components = await cols.matches
        .aggregate<{ _id: string; components: string[] }>([
            { $match: { campaign: { $in: ids } } },
            { $group: { _id: "$campaign", components: { $addToSet: "$component" } } },
        ])
        .toArray();
    const byId = new Map(components.map((c) => [c._id, c.components.sort()]));
    return {
        dataAsOf: meta.dataAsOf.toISOString(),
        campaigns: Object.fromEntries(docs.sort((a, b) => a._id.localeCompare(b._id)).map((d) => [d._id, { manufacturer: d.manufacturer, components: byId.get(d._id) ?? [] }])),
    };
}
