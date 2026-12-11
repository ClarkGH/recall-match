// Mongo side of the ingest (docs/specs/ingest.md#collections). Kept apart from
// the CLI so tests/integration can run it against Atlas Local.
import { randomUUID } from "node:crypto";
import type { AnyBulkWriteOperation, Collection, Db } from "mongodb";
import { EMBEDDING_DIMENSIONS, MATCHES_COLLECTION, MATCHES_VECTOR_INDEX } from "../../shared/utils/embedding.ts";
import { embeddingText, textHash } from "./embedding-text.ts";
import type { CampaignFields, MatchGroup } from "./group.ts";

export const CAMPAIGNS_COLLECTION = "recall_campaigns";
export const META_COLLECTION = "ingest_meta";
const META_ID = "recalls";
const BATCH_SIZE = 1000;

export type CampaignDoc = {
    _id: string;
    manufacturer: string;
    summary: string;
    consequence: string;
    remedy: string;
    notes: string;
    receivedDate: Date | null;
    doNotDrive: boolean | null;
    parkOutside: boolean | null;
    runId: string;
};

export type MatchDoc = {
    _id: string;
    campaign: string;
    component: string;
    vehicleKeys: string[];
    partKeys: string[];
    partNumbersRaw: string[];
    textHash: string;
    runId: string;
    embedding?: number[];
    embeddingModel?: string;
};

export type RunCounts = Record<string, number>;

export type MetaDoc = {
    _id: string;
    runId: string;
    dataAsOf: Date;
    status: "running" | "complete";
    startedAt: Date;
    finishedAt?: Date;
    counts?: RunCounts;
};

export type Collections = {
    campaigns: Collection<CampaignDoc>;
    matches: Collection<MatchDoc>;
    meta: Collection<MetaDoc>;
};

export function collections(db: Db): Collections {
    return {
        campaigns: db.collection<CampaignDoc>(CAMPAIGNS_COLLECTION),
        matches: db.collection<MatchDoc>(MATCHES_COLLECTION),
        meta: db.collection<MetaDoc>(META_COLLECTION),
    };
}

export class IncompleteRunError extends Error {
    readonly missing: number;
    constructor(missing: number) {
        super(`${missing} search docs have no vector yet; the run stays "running"`);
        this.missing = missing;
    }
}

// Every run writes its id on each doc it sees; docs with an older id are stale.
export async function beginRun({ meta }: Collections, dataAsOf: Date) {
    const runId = randomUUID();
    await meta.updateOne(
        { _id: META_ID },
        { $set: { runId, dataAsOf, status: "running", startedAt: new Date() }, $unset: { finishedAt: "", counts: "" } },
        { upsert: true },
    );
    return runId;
}

function toDate(isoDay: string | null) {
    return isoDay ? new Date(`${isoDay}T00:00:00Z`) : null;
}

async function bulkInBatches<T extends { _id: string }>(collection: Collection<T>, ops: AnyBulkWriteOperation<T>[]) {
    for (let i = 0; i < ops.length; i += BATCH_SIZE) {
        await collection.bulkWrite(ops.slice(i, i + BATCH_SIZE), { ordered: false });
    }
}

export async function writeCampaigns({ campaigns }: Collections, fields: Iterable<CampaignFields>, runId: string) {
    const ops: AnyBulkWriteOperation<CampaignDoc>[] = [...fields].map((c) => ({
        updateOne: {
            filter: { _id: c.campaign },
            update: {
                $set: {
                    manufacturer: c.manufacturer,
                    summary: c.summary,
                    consequence: c.consequence,
                    remedy: c.remedy,
                    notes: c.notes,
                    receivedDate: toDate(c.receivedDate),
                    doNotDrive: c.doNotDrive,
                    parkOutside: c.parkOutside,
                    runId,
                },
            },
            upsert: true,
        },
    }));
    await bulkInBatches(campaigns, ops);
}

// Hash → text for every search doc, so step 6 can embed the hashes with no vector.
export type EmbeddingTexts = Map<string, string>;

export async function writeMatches(
    { matches }: Collections,
    groups: Iterable<MatchGroup>,
    campaigns: Map<string, CampaignFields>,
    runId: string,
): Promise<EmbeddingTexts> {
    const texts: EmbeddingTexts = new Map();
    const ops: AnyBulkWriteOperation<MatchDoc>[] = [];
    for (const g of groups) {
        const campaign = campaigns.get(g.campaign);
        if (!campaign) throw new Error(`Search unit ${g.id} has no campaign`);
        const text = embeddingText({ component: g.component, summary: campaign.summary, consequence: campaign.consequence });
        const hash = textHash(text);
        texts.set(hash, text);

        // In a pipeline update a string starting with "$" reads as a field path,
        // so NHTSA's text goes in as $literal.
        const keepIfSameText = (field: string) => ({ $cond: [{ $eq: ["$textHash", hash] }, `$${field}`, "$$REMOVE"] });
        ops.push({
            updateOne: {
                filter: { _id: g.id },
                update: [{
                    $set: {
                        campaign: { $literal: g.campaign },
                        component: { $literal: g.component },
                        vehicleKeys: { $literal: [...g.vehicleKeys] },
                        partKeys: { $literal: [...g.partKeys] },
                        partNumbersRaw: { $literal: [...g.partNumbersRaw] },
                        embedding: keepIfSameText("embedding"),
                        embeddingModel: keepIfSameText("embeddingModel"),
                        textHash: { $literal: hash },
                        runId: { $literal: runId },
                    },
                }],
                upsert: true,
            },
        });
    }
    await bulkInBatches(matches, ops);
    return texts;
}

export function countMissingVectors({ matches }: Collections, runId: string) {
    return matches.countDocuments({ runId, embedding: { $exists: false } });
}

// Deletes what this run didn't see, then lets search use the data.
export async function finishRun(cols: Collections, runId: string, counts: RunCounts) {
    const current = await cols.meta.findOne({ _id: META_ID });
    if (current?.runId !== runId) throw new Error(`Run ${runId} is not the latest run; another ingest started since`);

    const missing = await countMissingVectors(cols, runId);
    if (missing > 0) throw new IncompleteRunError(missing);

    const removedMatches = (await cols.matches.deleteMany({ runId: { $ne: runId } })).deletedCount;
    const removedCampaigns = (await cols.campaigns.deleteMany({ runId: { $ne: runId } })).deletedCount;
    await cols.meta.updateOne(
        { _id: META_ID, runId },
        { $set: { status: "complete", finishedAt: new Date(), counts: { ...counts, removedMatches, removedCampaigns } } },
    );
    return { removedMatches, removedCampaigns };
}

export function readMeta({ meta }: Collections) {
    return meta.findOne({ _id: META_ID });
}

// --- Indexes ----------------------------------------------------------------

// A part lookup filters on partKeys and vehicleKeys, but Mongo can't index two
// arrays in one compound index; partKeys is the selective one.
export async function ensurePartIndex({ matches }: Collections) {
    await matches.createIndex({ partKeys: 1 }, { name: "partKeys" });
}

export const vectorIndexDefinition = {
    fields: [
        { type: "vector", path: "embedding", numDimensions: EMBEDDING_DIMENSIONS, similarity: "cosine" },
        { type: "filter", path: "vehicleKeys" },
    ],
};

type IndexField = { type?: string; path?: string; numDimensions?: number };
type SearchIndexInfo = { name: string; status?: string; queryable?: boolean; latestDefinition?: { fields?: IndexField[] } };

async function getVectorIndex(matches: Collection<MatchDoc>) {
    const [index] = (await matches.listSearchIndexes(MATCHES_VECTOR_INDEX).toArray()) as SearchIndexInfo[];
    return index;
}

// Compared field by field: Mongo may add defaults to the definition it stores.
function isCurrent(fields: IndexField[] = []) {
    const vector = fields.find((f) => f.type === "vector" && f.path === "embedding");
    const filter = fields.some((f) => f.type === "filter" && f.path === "vehicleKeys");
    return vector?.numDimensions === EMBEDDING_DIMENSIONS && filter;
}

export async function ensureVectorIndex({ matches }: Collections, { waitMs = 120_000, log = console.log } = {}) {
    const existing = await getVectorIndex(matches);
    if (!existing) {
        await matches.createSearchIndex({ name: MATCHES_VECTOR_INDEX, type: "vectorSearch", definition: vectorIndexDefinition });
        log(`Created vector index ${MATCHES_VECTOR_INDEX}`);
    } else if (!isCurrent(existing.latestDefinition?.fields)) {
        await matches.updateSearchIndex(MATCHES_VECTOR_INDEX, vectorIndexDefinition);
        log(`Updated vector index ${MATCHES_VECTOR_INDEX} (rebuilding)`);
    }

    const deadline = Date.now() + waitMs;
    for (;;) {
        const index = await getVectorIndex(matches);
        if (index?.queryable && index.status === "READY" && isCurrent(index.latestDefinition?.fields)) return;
        if (Date.now() > deadline) {
            // mongot pauses index builds when its disk is over 85% full (docker-compose.yml keeps it in RAM).
            throw new Error(`Index ${MATCHES_VECTOR_INDEX} not queryable after ${waitMs / 1000}s (status: ${index?.status ?? "missing"})`);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
}
