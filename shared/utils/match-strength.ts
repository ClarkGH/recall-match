// Score cut-offs for words matches. Mongo's score is (1 + cos) / 2, where 0.5 is
// unrelated. Copied from VectorRAGNuxt (O3) and kept after the slice 3 eval beat
// the tuned ones on test: docs/specs/eval.md#result. Change them only through a run.
export type Cutoffs = { possible: number; strong: number | null };

// strong: null means no score is trusted enough to say "Strong match" (E3, docs/specs/eval.md).
export const MATCH_CUTOFFS: Cutoffs = { possible: 0.65, strong: 0.78 };

// "part": the user's part number is listed in the recall. Exact, no score.
export type MatchStrength = "part" | "strong" | "possible";

// Null: below the threshold, not shown (O6).
export function matchStrength(score: number, cutoffs: Cutoffs = MATCH_CUTOFFS): Exclude<MatchStrength, "part"> | null {
    if (cutoffs.strong !== null && score >= cutoffs.strong) return "strong";
    if (score >= cutoffs.possible) return "possible";
    return null;
}

export const MATCH_LABEL: Record<MatchStrength, string> = {
    part: "A recall covering your vehicle lists this part number",
    strong: "Strong match",
    possible: "Possible match",
};
