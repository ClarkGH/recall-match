import { createHash } from "node:crypto";
import { cleanText } from "../../shared/utils/clean-text.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../shared/utils/embedding.ts";
import { stripOpening } from "../../shared/utils/recall-summary.ts";

export function embeddingText(parts: { component: string; summary: string; consequence: string }) {
    return cleanText([`${parts.component}.`, stripOpening(parts.summary), parts.consequence].join(" "));
}

// The model and dimensions are in the hash, so a model change re-embeds everything.
export function textHash(text: string) {
    return createHash("sha256").update(`${EMBEDDING_MODEL}\n${EMBEDDING_DIMENSIONS}\n${text}`).digest("hex");
}
