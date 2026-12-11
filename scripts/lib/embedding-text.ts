import { createHash } from "node:crypto";
import { cleanText } from "../../shared/utils/clean-text.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../shared/utils/embedding.ts";

// O1: "X is recalling certain [vehicles]." Measured on the 2026-12-10 file: the
// sentence ends at a period followed by a capital, but not at "Inc." or "Co.".
const OPENING = /^.{0,200}?\b[Ii]s recalling\b.*?(?<!\b(?:Inc|Co|Corp|Ltd|No))\.(?=\s+["(A-Z0-9]|\s*$)/;

// A summary that is one long sentence holds the defect too; keep it whole.
export function stripOpening(summary: string) {
    const match = OPENING.exec(summary);
    if (!match) return summary;
    return summary.slice(match[0].length).trim() || summary;
}

export function embeddingText(parts: { component: string; summary: string; consequence: string }) {
    return cleanText([`${parts.component}.`, stripOpening(parts.summary), parts.consequence].join(" "));
}

// The model and dimensions are in the hash, so a model change re-embeds everything.
export function textHash(text: string) {
    return createHash("sha256").update(`${EMBEDDING_MODEL}\n${EMBEDDING_DIMENSIONS}\n${text}`).digest("hex");
}
