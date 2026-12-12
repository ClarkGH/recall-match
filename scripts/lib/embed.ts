// Embedding step of the ingest (docs/specs/ingest.md#embedding): copy vectors
// that already exist for a hash, embed the rest in batches, stop cleanly on quota.
import type { AnyBulkWriteOperation } from "mongodb";
import OpenAI from "openai";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, embedTexts } from "../../shared/utils/embedding.ts";
import type { Collections, MatchDoc } from "../../shared/utils/recall-db.ts";
import type { EmbeddingTexts } from "./store.ts";

export const EMBED_BATCH_SIZE = 100;

// Thrown when OpenAI says to stop for the day; everything written so far stays,
// so the next `pnpm ingest` resumes.
export class EmbeddingStoppedError extends Error {}

export type EmbedSummary = { hashes: number; copied: number; embedded: number; calls: number };

function isQuotaStop(err: unknown) {
    return err instanceof OpenAI.RateLimitError && (err.code === "insufficient_quota" || /per day/i.test(err.message));
}

async function hashesWithoutVector({ matches }: Collections, runId: string) {
    return (await matches.distinct("textHash", { runId, embedding: { $exists: false } })) as string[];
}

async function saveVectors({ matches }: Collections, vectors: Map<string, number[]>) {
    const ops: AnyBulkWriteOperation<MatchDoc>[] = [...vectors].map(([hash, embedding]) => ({
        updateMany: {
            filter: { textHash: hash, embedding: { $exists: false } },
            update: { $set: { embedding, embeddingModel: EMBEDDING_MODEL } },
        },
    }));
    if (ops.length) await matches.bulkWrite(ops, { ordered: false });
}

// Any doc with the same hash will do, from this run or an older one: the hash
// covers model, dimensions and text.
async function copyKnownVectors(cols: Collections, hashes: string[]) {
    const known = new Map<string, number[]>();
    const found = cols.matches.find(
        { textHash: { $in: hashes }, embedding: { $exists: true } },
        { projection: { textHash: 1, embedding: 1 } },
    );
    for await (const doc of found) {
        if (doc.embedding && !known.has(doc.textHash)) known.set(doc.textHash, doc.embedding);
    }
    await saveVectors(cols, known);
    return known.size;
}

export async function embedMissing(
    cols: Collections,
    openai: OpenAI,
    runId: string,
    texts: EmbeddingTexts,
    { batchSize = EMBED_BATCH_SIZE, log = console.log as (message: string) => void } = {},
): Promise<EmbedSummary> {
    const missing = await hashesWithoutVector(cols, runId);
    const copied = await copyKnownVectors(cols, missing);
    const toEmbed = await hashesWithoutVector(cols, runId);
    log(`${missing.length} texts need vectors: ${copied} copied from existing docs, ${toEmbed.length} to embed`);

    let embedded = 0;
    let calls = 0;
    for (let i = 0; i < toEmbed.length; i += batchSize) {
        const batch = toEmbed.slice(i, i + batchSize).map((hash) => {
            const text = texts.get(hash);
            if (text === undefined) throw new Error(`No text for hash ${hash}; was it written by this run?`);
            return { hash, text };
        });

        let vectors: number[][];
        try {
            calls++;
            vectors = await embedTexts(openai, batch.map((b) => b.text));
        } catch (err) {
            if (!isQuotaStop(err)) throw err;
            // R5: status and code only; the message may echo request details.
            const { status, code } = err as InstanceType<typeof OpenAI.RateLimitError>;
            throw new EmbeddingStoppedError(
                `OpenAI stopped the run (${status} ${code ?? "rate limit"}) after ${embedded} of ${toEmbed.length} texts. `
                + `Run pnpm ingest again later to embed the rest.`,
            );
        }

        if (vectors.length !== batch.length) throw new Error(`Asked for ${batch.length} vectors, got ${vectors.length}`);
        const byHash = new Map<string, number[]>();
        batch.forEach(({ hash }, j) => {
            const vector = vectors[j];
            if (vector?.length !== EMBEDDING_DIMENSIONS) throw new Error(`Bad vector for hash ${hash}`);
            byHash.set(hash, vector);
        });
        await saveVectors(cols, byHash);
        embedded += batch.length;
        log(`  embedded ${embedded}/${toEmbed.length}`);
    }

    return { hashes: missing.length, copied, embedded, calls };
}
