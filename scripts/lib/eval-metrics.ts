// Pure eval math: metrics, cut-off sweep and the compare call (docs/specs/eval.md).
import type { RankedRecall } from "../../server/utils/match.ts";
import { MATCH_MAX_RESULTS } from "../../server/utils/match.ts";
import type {
    GoldenKind, NoneMetrics, PartMetrics, ProblemMetrics, QueryRecord, RankedCampaign, Split, SplitSummary,
} from "../../shared/types/eval.ts";
import type { MatchResponse } from "../../shared/types/match.ts";
import { rightCount } from "../../shared/utils/eval-compare.ts";
import type { Cutoffs } from "../../shared/utils/match-strength.ts";
import { vehicleKey, type Vehicle } from "../../shared/utils/vehicle-key.ts";

// Shared with the /evals page, so it shows the same call as `pnpm eval compare`.
export { compareRuns, rightCount, type Comparison } from "../../shared/utils/eval-compare.ts";

export type GoldenEntry = {
    kind: GoldenKind;
    split: Split;
    vehicle: Vehicle;
    query: string;
    relevant: Record<string, number>;
    reviewed: boolean;
};
export type GoldenSet = { version: number; dataAsOf: string; queries: GoldenEntry[] };

// The same words appear for two vehicles, so the vehicle is part of the id.
export const queryId = (q: Pick<GoldenEntry, "vehicle" | "query">) => `${vehicleKey(q.vehicle)} :: ${q.query}`;

const KINDS = new Set(["part", "problem", "none"]);
const SPLITS = new Set(["tune", "test"]);

export function parseGolden(json: unknown): GoldenSet {
    const g = json as Partial<GoldenSet> | null;
    if (!g || typeof g.version !== "number" || typeof g.dataAsOf !== "string" || !Array.isArray(g.queries)) {
        throw new Error("Golden set needs version, dataAsOf and queries");
    }
    const ids = new Set<string>();
    for (const [i, q] of g.queries.entries()) {
        const where = `Golden query ${i + 1}`;
        if (!KINDS.has(q?.kind) || !SPLITS.has(q?.split)) throw new Error(`${where}: bad kind or split`);
        const v = q.vehicle;
        if (typeof v?.make !== "string" || typeof v.model !== "string" || !Number.isInteger(v.year)) throw new Error(`${where}: bad vehicle`);
        if (typeof q.query !== "string" || !q.query.trim()) throw new Error(`${where}: empty query`);
        if (typeof q.relevant !== "object" || q.relevant === null || Object.values(q.relevant).some((x) => x !== 1 && x !== 2)) {
            throw new Error(`${where}: relevant grades must be 1 or 2`);
        }
        if ((q.kind === "none") !== (Object.keys(q.relevant).length === 0)) throw new Error(`${where}: only "none" has no labels`);
        const id = queryId(q);
        if (ids.has(id)) throw new Error(`${where}: duplicate id ${id}`);
        ids.add(id);
    }
    return g as GoldenSet;
}

export function gradeRanking(ranked: RankedRecall[], relevant: Record<string, number>): RankedCampaign[] {
    return ranked.map((r) => ({ campaign: r.campaign, score: r.score, grade: relevant[r.campaign] ?? 0 }));
}

// What the page would show. Part hits ignore cut-offs, as on the page.
export function shownAt(ranked: RankedCampaign[], via: MatchResponse["via"], possible: number) {
    if (via === "none") return [];
    const kept = via === "part" ? ranked : ranked.filter((r) => r.score >= possible);
    return kept.slice(0, MATCH_MAX_RESULTS).map((r) => r.campaign);
}

export const hitAt = (ranked: RankedCampaign[], k: number) => ranked.slice(0, k).some((r) => r.grade === 2);

const dcg = (grades: number[]) => grades.slice(0, 5).reduce((sum, g, i) => sum + (2 ** g - 1) / Math.log2(i + 2), 0);

export function ndcgAt5(ranked: RankedCampaign[], relevant: Record<string, number>) {
    const ideal = dcg(Object.values(relevant).sort((a, b) => b - a));
    return ideal ? dcg(ranked.map((r) => r.grade)) / ideal : 0;
}

function metricsOf(kind: GoldenKind, ranked: RankedCampaign[], shown: string[], relevant: Record<string, number>) {
    if (kind === "none") return { quiet: shown.length === 0 } satisfies NoneMetrics;
    if (kind === "part") {
        const found = ranked.map((r) => r.campaign).sort();
        const labels = Object.keys(relevant).sort();
        return { exact: found.length === labels.length && found.every((c, i) => c === labels[i]) } satisfies PartMetrics;
    }
    const labeledShown = shown.filter((c) => relevant[c]).length;
    return {
        hit3: hitAt(ranked, 3),
        ndcg5: ndcgAt5(ranked, relevant),
        found: labeledShown > 0,
        noise: shown.length - labeledShown,
    } satisfies ProblemMetrics;
}

export function scoreQuery(entry: GoldenEntry, via: MatchResponse["via"], ranked: RankedRecall[], cutoffs: Cutoffs): QueryRecord {
    const graded = gradeRanking(ranked, entry.relevant);
    const shown = shownAt(graded, via, cutoffs.possible);
    return {
        id: queryId(entry),
        kind: entry.kind,
        split: entry.split,
        via,
        expected: entry.relevant,
        ranked: graded,
        shown,
        metrics: metricsOf(entry.kind, graded, shown, entry.relevant),
    };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function summarize(queries: QueryRecord[], split: Split): SplitSummary {
    const of = <M>(kind: GoldenKind) => queries.filter((q) => q.split === split && q.kind === kind).map((q) => q.metrics as M);
    const problem = of<ProblemMetrics>("problem");
    const none = of<NoneMetrics>("none");
    const part = of<PartMetrics>("part");
    return {
        problem: problem.length,
        hit3: problem.filter((m) => m.hit3).length,
        ndcg5: mean(problem.map((m) => m.ndcg5)),
        found: problem.filter((m) => m.found).length,
        noise: mean(problem.map((m) => m.noise)),
        none: none.length,
        quiet: none.filter((m) => m.quiet).length,
        part: part.length,
        exact: part.filter((m) => m.exact).length,
    };
}

// Re-grades saved rankings at other cut-offs; no search, no API call.
export function rescore(queries: QueryRecord[], cutoffs: Cutoffs): QueryRecord[] {
    return queries.map((q) => {
        const shown = shownAt(q.ranked, q.via, cutoffs.possible);
        return { ...q, shown, metrics: metricsOf(q.kind, q.ranked, shown, q.expected) };
    });
}

// Halfway to the next lower score: same results on these searches, less brittle.
function between(lower: number | undefined, at: number) {
    if (lower === undefined) return at;
    const mid = Math.round(((lower + at) / 2) * 10_000) / 10_000;
    return mid > lower && mid <= at ? mid : at;
}

export const STRONG_PRECISION = 0.9;

export type TuneResult = {
    cutoffs: Cutoffs;
    right: number;
    of: number;
    strongPrecision: number | null;
    strongShown: number;
};

// E2 + E3, on the `tune` split only.
export function tuneCutoffs(queries: QueryRecord[]): TuneResult {
    const tune = queries.filter((q) => q.split === "tune" && q.kind !== "part");
    const scores = [...new Set(tune.filter((q) => q.via === "words").flatMap((q) => q.ranked.map((r) => r.score)))].sort((a, b) => b - a);
    if (!scores.length) throw new Error("No words searches in the tune split to tune on");

    let best = { at: scores[0]!, right: -1, lower: undefined as number | undefined };
    for (const [i, at] of scores.entries()) {
        const right = rightCount(summarize(rescore(tune, { possible: at, strong: null }), "tune"));
        // Scores run high to low, so only a strictly better count moves lower (E2: ties go higher).
        if (right > best.right) best = { at, right, lower: scores[i + 1] };
    }
    const possible = between(best.lower, best.at);

    const shown = rescore(tune, { possible, strong: null })
        .filter((q) => q.via === "words")
        .flatMap((q) => q.shown.map((c) => ({ score: q.ranked.find((r) => r.campaign === c)!.score, labeled: (q.expected[c] ?? 0) > 0 })))
        .sort((a, b) => b.score - a.score);
    let strong: number | null = null;
    let strongPrecision: number | null = null;
    let strongShown = 0;
    for (let i = 0; i < shown.length; i++) {
        if (shown[i + 1]?.score === shown[i]!.score) continue;
        const above = shown.slice(0, i + 1);
        const precision = above.filter((s) => s.labeled).length / above.length;
        if (precision >= STRONG_PRECISION) {
            strong = between(shown[i + 1]?.score, shown[i]!.score);
            strongPrecision = precision;
            strongShown = above.length;
        }
    }
    return { cutoffs: { possible, strong }, right: best.right, of: tune.filter((q) => q.kind !== "part").length, strongPrecision, strongShown };
}

// Labels written against an older file: each labeled campaign must still cover the vehicle.
export function labelProblems(golden: GoldenSet, known: (key: string) => boolean, covered: (key: string) => Set<string>) {
    const problems: string[] = [];
    for (const q of golden.queries) {
        const key = vehicleKey(q.vehicle);
        if (!known(key)) {
            problems.push(`${queryId(q)}: vehicle not in the loaded data`);
            continue;
        }
        const has = covered(key);
        for (const campaign of Object.keys(q.relevant)) {
            if (!has.has(campaign)) problems.push(`${queryId(q)}: ${campaign} no longer covers this vehicle`);
        }
    }
    return problems;
}
