// Ingest and search must embed the same way, or every score is meaningless:
// vectors from different models (or text formats) don't share a space.
import type OpenAI from "openai";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;

export const MATCHES_COLLECTION = "recall_matches";
export const MATCHES_VECTOR_INDEX = "recall_matches_embedding";

// Returns one vector per input, in input order.
export async function embedTexts(openai: OpenAI, texts: string[]): Promise<number[][]> {
    const res = await openai.embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
    });
    return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}
