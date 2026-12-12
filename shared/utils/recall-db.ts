// Collections written by ingest and read by search (docs/specs/ingest.md#collections).
// Server and scripts only: these types include fields the client must never see.
import type { Collection, Db } from "mongodb";
import { MATCHES_COLLECTION } from "./embedding.ts";

export const CAMPAIGNS_COLLECTION = "recall_campaigns";
export const META_COLLECTION = "ingest_meta";
export const META_ID = "recalls";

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

export function recallCollections(db: Db): Collections {
    return {
        campaigns: db.collection<CampaignDoc>(CAMPAIGNS_COLLECTION),
        matches: db.collection<MatchDoc>(MATCHES_COLLECTION),
        meta: db.collection<MetaDoc>(META_COLLECTION),
    };
}

export function readIngestMeta({ meta }: Pick<Collections, "meta">) {
    return meta.findOne({ _id: META_ID });
}
