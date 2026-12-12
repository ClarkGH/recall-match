// The compare call and run-file parsing, used by both `pnpm eval` and the /evals page.
import type { RunFile, SplitSummary } from "../types/eval.ts";

// Problem searches with a labeled recall shown, plus none searches showing nothing.
export const rightCount = (s: SplitSummary) => s.found + s.quiet;

export const pct = (n: number, of: number) => (of ? `${n}/${of} (${Math.round((100 * n) / of)}%)` : "–");

export function summaryRows(s: SplitSummary) {
    return {
        "Hit@3 (problem)": pct(s.hit3, s.problem),
        "nDCG@5 (problem)": s.ndcg5.toFixed(3),
        "Found (problem)": pct(s.found, s.problem),
        "Noise per search (problem)": s.noise.toFixed(2),
        "Quiet (none)": pct(s.quiet, s.none),
        "Exact (part)": pct(s.exact, s.part),
        "Right (found + quiet)": pct(rightCount(s), s.problem + s.none),
    };
}

export type Comparison = { adopt: boolean; reasons: string[]; warnings: string[] };

// The adoption rule fixed before any run (docs/specs/eval.md#comparing-runs).
export function compareRuns(a: RunFile, b: RunFile): Comparison {
    const warnings: string[] = [];
    if (a.dataAsOf !== b.dataAsOf) warnings.push(`Different data: ${a.dataAsOf} vs ${b.dataAsOf}`);
    if (a.embeddingModel !== b.embeddingModel) warnings.push(`Different models: ${a.embeddingModel} vs ${b.embeddingModel}`);
    if (a.goldenVersion !== b.goldenVersion) warnings.push(`Different golden sets: v${a.goldenVersion} vs v${b.goldenVersion}`);
    const order = (r: RunFile) => new Map(r.queries.map((q) => [q.id, q.ranked.map((x) => x.campaign).join(",")]));
    const orderB = order(b);
    const moved = [...order(a)].filter(([id, ranked]) => orderB.get(id) !== ranked).length;
    // OpenAI embeddings drift slightly between calls (seen: up to 0.002), which can swap near-ties.
    if (moved) warnings.push(`${moved} search${moved === 1 ? "" : "es"} ranked in a different order; near-ties can swap from embedding drift alone`);

    const sa = a.summary.test;
    const sb = b.summary.test;
    const ofA = sa.problem + sa.none;
    const ofB = sb.problem + sb.none;
    if (ofA !== ofB) warnings.push(`Different test sizes: ${ofA} vs ${ofB}`);
    const shareA = ofA ? rightCount(sa) / ofA : 0;
    const shareB = ofB ? rightCount(sb) / ofB : 0;
    const reasons = [
        `Right on test: ${rightCount(sa)}/${ofA} → ${rightCount(sb)}/${ofB} (needs at least the same share)`,
        `Found on test: ${sa.found} → ${sb.found} (may drop by at most 1)`,
    ];
    return { adopt: shareB >= shareA && sb.found >= sa.found - 1, reasons, warnings };
}

export function parseRunFile(json: unknown, name: string): RunFile {
    const run = json as Partial<RunFile> | null;
    if (run?.format !== 1 || !Array.isArray(run.queries) || !run.summary || !run.cutoffs || typeof run.label !== "string") {
        throw new Error(`${name} is not a run file`);
    }
    return run as RunFile;
}
