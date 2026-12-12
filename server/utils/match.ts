// Match logic without h3/Nuxt imports, so it's unit- and integration-testable.
// Rules M1–M6 and protections R1–R2: docs/specs/match.md.
import type { Db } from "mongodb";
import type OpenAI from "openai";
import type { MatchResponse, RecallResult } from "../../shared/types/match.ts";
import { embedTexts, MATCHES_VECTOR_INDEX } from "../../shared/utils/embedding.ts";
import { matchStrength, type MatchStrength } from "../../shared/utils/match-strength.ts";
import { queryPartKeys } from "../../shared/utils/part-number.ts";
import { readIngestMeta, recallCollections, type CampaignDoc } from "../../shared/utils/recall-db.ts";
import { vehicleKey, type Vehicle } from "../../shared/utils/vehicle-key.ts";
import { getVehicleCatalog } from "./vehicles.ts";

export const MATCH_MAX_QUERY_LENGTH = 200;
export const MATCH_MAX_RESULTS = 5;
// Above the most search docs any vehicle has (53 on the 2026-12-10 file), so the
// exact search ranks every recall of the car.
const VECTOR_LIMIT = 200;

// Bad client input; the handler turns it into a 400.
export class MatchInputError extends Error {}
// No complete load yet (a load is running or never finished); the handler sends 503.
export class DataNotReadyError extends Error {}

// R1: only JSON. Browsers can send form-encoded or text/plain POSTs cross-site
// without a CORS preflight, and h3 would parse form bodies into an object.
export function isJsonContentType(header: string | undefined) {
    return header?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

export type MatchRequest = { vehicle: Vehicle; query: string };

// R2: exact types, so request data can never become a Mongo operator.
export function parseMatchBody(body: unknown): MatchRequest {
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new MatchInputError("Body must be a JSON object");
    }
    const { make, model, year, query } = body as Record<string, unknown>;
    if (typeof make !== "string" || !make.trim() || make.length > 100) throw new MatchInputError("make must be a short string");
    if (typeof model !== "string" || !model.trim() || model.length > 100) throw new MatchInputError("model must be a short string");
    if (typeof year !== "number" || !Number.isInteger(year)) throw new MatchInputError("year must be an integer");
    if (typeof query !== "string") throw new MatchInputError("query must be a string");
    const trimmed = query.trim();
    if (!trimmed || trimmed.length > MATCH_MAX_QUERY_LENGTH) {
        throw new MatchInputError(`query must be 1-${MATCH_MAX_QUERY_LENGTH} characters`);
    }
    return { vehicle: { make, model, year }, query: trimmed };
}

// M3: part keys and no word of 4+ letters (the same "word" as the normalizer's P4).
export function isOnlyPartNumber(query: string) {
    return queryPartKeys(query).length > 0 && !/(?:^|\s)[A-Za-z]{4,}(?=\s|$)/.test(query);
}

export type ScoredDoc = { campaign: string; component: string; score: number; partNumbersRaw?: string[] };
export type RankedRecall = { campaign: string; score: number; components: string[]; partNumbersRaw: string[] };

// M5: best score per campaign, components best first. Every recall, no cut-off.
export function rankCampaigns(docs: ScoredDoc[]): RankedRecall[] {
    const byCampaign = new Map<string, { score: number; components: string[]; partNumbersRaw: Set<string> }>();
    for (const doc of [...docs].sort((a, b) => b.score - a.score)) {
        let entry = byCampaign.get(doc.campaign);
        if (!entry) byCampaign.set(doc.campaign, (entry = { score: doc.score, components: [], partNumbersRaw: new Set() }));
        entry.components.push(doc.component);
        doc.partNumbersRaw?.forEach((raw) => entry.partNumbersRaw.add(raw));
    }
    return [...byCampaign].map(([campaign, e]) => ({ campaign, score: e.score, components: e.components, partNumbersRaw: [...e.partNumbersRaw] }));
}

// M6: threshold, then top N.
export function collapseToRecalls(docs: ScoredDoc[], strengthOf: (score: number) => MatchStrength | null) {
    const kept: (RankedRecall & { strength: MatchStrength })[] = [];
    for (const recall of rankCampaigns(docs)) {
        const strength = strengthOf(recall.score);
        if (strength) kept.push({ ...recall, strength });
    }
    return kept.slice(0, MATCH_MAX_RESULTS);
}

function toResult(
    hit: ReturnType<typeof collapseToRecalls>[number],
    campaign: CampaignDoc | undefined,
): RecallResult {
    if (!campaign) throw new Error(`Search doc for ${hit.campaign} has no campaign doc`);
    return {
        campaign: hit.campaign,
        components: hit.components,
        strength: hit.strength,
        manufacturer: campaign.manufacturer,
        summary: campaign.summary,
        consequence: campaign.consequence,
        remedy: campaign.remedy,
        receivedDate: campaign.receivedDate?.toISOString().slice(0, 10) ?? null,
        doNotDrive: campaign.doNotDrive,
        parkOutside: campaign.parkOutside,
        ...(hit.strength === "part" && { partNumbersRaw: hit.partNumbersRaw }),
    };
}

export type SearchResult = { dataAsOf: string; via: MatchResponse["via"]; docs: ScoredDoc[] };
export type EmbedQuery = (query: string) => Promise<number[]>;

// M1–M4 without cut-offs. The eval calls this with pre-made vectors, so it grades
// the same search the page runs.
export async function searchRecalls(db: Db, { vehicle, query }: MatchRequest, embedQuery: EmbedQuery): Promise<SearchResult> {
    const cols = recallCollections(db);
    const meta = await readIngestMeta(cols);
    if (meta?.status !== "complete") throw new DataNotReadyError("Recall data is loading");
    const dataAsOf = meta.dataAsOf.toISOString();

    // M1
    const key = vehicleKey(vehicle);
    if (!(await getVehicleCatalog(db, meta.runId)).has(key)) throw new MatchInputError("Unknown vehicle");

    // M2: keys are letters and digits only, and the vehicle key is a plain string.
    const partKeys = queryPartKeys(query);
    if (partKeys.length) {
        const docs = await cols.matches
            .find({ partKeys: { $in: partKeys }, vehicleKeys: key }, { projection: { _id: 0, campaign: 1, component: 1, partNumbersRaw: 1 } })
            .toArray();
        if (docs.length) return { dataAsOf, via: "part", docs: docs.map((d) => ({ ...d, score: 1 })) };
        if (isOnlyPartNumber(query)) return { dataAsOf, via: "none", docs: [] }; // M3
    }

    // M4: exact (ENN) search, O4. numCandidates must be left out when exact is set.
    const queryVector = await embedQuery(query);
    const docs = await cols.matches
        .aggregate<ScoredDoc>([
            {
                $vectorSearch: {
                    index: MATCHES_VECTOR_INDEX,
                    path: "embedding",
                    queryVector,
                    exact: true,
                    limit: VECTOR_LIMIT,
                    filter: { vehicleKeys: { $in: [key] } },
                },
            },
            { $project: { _id: 0, campaign: 1, component: 1, score: { $meta: "vectorSearchScore" } } },
        ])
        .toArray();
    return { dataAsOf, via: "words", docs };
}

// beforeEmbed runs only on the words path, right before the paid call: budgets and limits go there.
// getOpenAI too: the client throws on a missing key, which mustn't break part-number searches.
export async function matchRecalls(db: Db, getOpenAI: () => OpenAI, request: MatchRequest, beforeEmbed: () => Promise<void>): Promise<MatchResponse> {
    const { dataAsOf, via, docs } = await searchRecalls(db, request, async (query) => {
        await beforeEmbed();
        const [vector] = await embedTexts(getOpenAI(), [query]);
        if (!vector) throw new Error("Embedding API returned no vector");
        return vector;
    });
    const hits = collapseToRecalls(docs, via === "part" ? () => "part" : (score) => matchStrength(score));
    if (!hits.length) return { dataAsOf, via: "none", results: [] };

    const campaigns = await recallCollections(db).campaigns.find({ _id: { $in: hits.map((h) => h.campaign) } }).toArray();
    const byId = new Map(campaigns.map((c) => [c._id, c]));
    return { dataAsOf, via, results: hits.map((h) => toResult(h, byId.get(h.campaign))) };
}
