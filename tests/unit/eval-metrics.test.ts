import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
    compareRuns, gradeRanking, hitAt, labelProblems, ndcgAt5, parseGolden, queryId, rescore, scoreQuery, shownAt, summarize, tuneCutoffs,
    type GoldenEntry,
} from "../../scripts/lib/eval-metrics.ts";
import type { GoldenKind, QueryRecord, RunFile, Split } from "../../shared/types/eval.ts";
import type { MatchResponse } from "../../shared/types/match.ts";

const ACCORD = { make: "HONDA", model: "ACCORD", year: 2018 };
const CUT = { possible: 0.7, strong: null };
let n = 0;

function rec(
    kind: GoldenKind, split: Split, via: MatchResponse["via"], ranked: [string, number][],
    relevant: Record<string, number> = {}, cutoffs = CUT,
): QueryRecord {
    const entry: GoldenEntry = { kind, split, vehicle: ACCORD, query: `q${n++}`, relevant, reviewed: false };
    return scoreQuery(entry, via, ranked.map(([campaign, score]) => ({ campaign, score, components: [], partNumbersRaw: [] })), cutoffs);
}

describe("ranking metrics", () => {
    const ranked = gradeRanking(
        [["A", 0.9], ["B", 0.8], ["C", 0.7]].map(([campaign, score]) => ({ campaign: campaign as string, score: score as number, components: [], partNumbersRaw: [] })),
        { B: 2, C: 1 },
    );

    it("grades unlisted recalls 0", () => {
        expect(ranked.map((r) => r.grade)).toEqual([0, 2, 1]);
    });

    it("hit@k needs a grade-2 recall in the top k", () => {
        expect(hitAt(ranked, 1)).toBe(false);
        expect(hitAt(ranked, 3)).toBe(true);
        expect(hitAt(gradeRanking([{ campaign: "C", score: 1, components: [], partNumbersRaw: [] }], { C: 1 }), 3)).toBe(false);
    });

    it("nDCG@5 against the best order of the labels", () => {
        // (3/log2 3 + 1/log2 4) / (3/log2 2 + 1/log2 3)
        expect(ndcgAt5(ranked, { B: 2, C: 1 })).toBeCloseTo(2.3928 / 3.6309, 4);
        expect(ndcgAt5(ranked, {})).toBe(0);
    });
});

describe("shownAt", () => {
    const ranked = [0.9, 0.8, 0.75, 0.72, 0.71, 0.705, 0.6].map((score, i) => ({ campaign: `C${i}`, score, grade: 0 }));

    it("shows words matches at or above the cut-off, at most 5", () => {
        expect(shownAt(ranked, "words", 0.75)).toEqual(["C0", "C1", "C2"]);
        expect(shownAt(ranked, "words", 0.7)).toHaveLength(5);
    });

    it("shows part hits whatever the cut-off, and nothing for none", () => {
        expect(shownAt([{ campaign: "P", score: 1, grade: 2 }], "part", 2)).toEqual(["P"]);
        expect(shownAt(ranked, "none", 0)).toEqual([]);
    });
});

describe("scoreQuery", () => {
    it("problem: found when a labeled recall is shown; noise counts the rest", () => {
        const q = rec("problem", "test", "words", [["X", 0.9], ["A", 0.8], ["Y", 0.75], ["B", 0.6]], { A: 1, B: 2 });
        expect(q.shown).toEqual(["X", "A", "Y"]);
        expect(q.metrics).toMatchObject({ found: true, noise: 2, hit3: false });
    });

    it("problem: not found when the labeled recall is below the cut-off", () => {
        expect(rec("problem", "test", "words", [["A", 0.69]], { A: 2 }).metrics).toMatchObject({ found: false, noise: 0, hit3: true });
    });

    it("none: quiet only when nothing is shown", () => {
        expect(rec("none", "test", "words", [["X", 0.69]]).metrics).toEqual({ quiet: true });
        expect(rec("none", "test", "words", [["X", 0.7]]).metrics).toEqual({ quiet: false });
        expect(rec("none", "test", "none", []).metrics).toEqual({ quiet: true });
    });

    it("part: exact only when the recalls found equal the labels", () => {
        expect(rec("part", "test", "part", [["A", 1]], { A: 2 }).metrics).toEqual({ exact: true });
        expect(rec("part", "test", "part", [["A", 1], ["B", 1]], { A: 2 }).metrics).toEqual({ exact: false });
        expect(rec("part", "test", "none", [], { A: 2 }).metrics).toEqual({ exact: false });
    });
});

describe("summarize", () => {
    it("counts each split on its own", () => {
        const queries = [
            rec("problem", "test", "words", [["A", 0.8]], { A: 2 }),
            rec("problem", "test", "words", [["X", 0.8], ["A", 0.5]], { A: 2 }),
            rec("none", "test", "words", [["X", 0.5]]),
            rec("part", "test", "part", [["A", 1]], { A: 2 }),
            rec("problem", "tune", "words", [["A", 0.8]], { A: 2 }),
        ];
        expect(summarize(queries, "test")).toEqual({
            problem: 2, hit3: 2, ndcg5: expect.closeTo((1 + 3 / Math.log2(3) / 3) / 2, 6) as number, found: 1, noise: 0.5,
            none: 1, quiet: 1, part: 1, exact: 1,
        });
        expect(summarize(queries, "tune")).toMatchObject({ problem: 1, found: 1, none: 0 });
    });
});

describe("rescore", () => {
    it("re-grades saved rankings at new cut-offs", () => {
        const [q] = rescore([rec("problem", "test", "words", [["X", 0.8], ["A", 0.75]], { A: 2 })], { possible: 0.78, strong: null });
        expect(q).toMatchObject({ shown: ["X"], metrics: { found: false, noise: 1 } });
    });
});

describe("tuneCutoffs", () => {
    it("picks the cut-off with the most tune searches right, halfway to the next score", () => {
        const result = tuneCutoffs([
            rec("problem", "tune", "words", [["A", 0.8], ["X", 0.7]], { A: 2 }),
            rec("problem", "tune", "words", [["Y", 0.75], ["B", 0.72]], { B: 2 }),
            rec("none", "tune", "words", [["Z", 0.71]]),
            rec("problem", "test", "words", [["Q", 0.99]], { Q: 2 }),
            rec("part", "tune", "part", [["P", 1]], { P: 2 }),
        ]);
        // Right at 0.72: both problem searches found, the none search quiet.
        expect(result).toMatchObject({ right: 3, of: 3 });
        expect(result.cutoffs.possible).toBe(0.715);
        // Shown at 0.715: A 0.8 (labeled), Y 0.75, B 0.72. Only "A and above" reaches 90%.
        expect(result.cutoffs.strong).toBe(0.775);
        expect(result).toMatchObject({ strongShown: 1, strongPrecision: 1 });
    });

    it("breaks ties toward the higher cut-off", () => {
        const result = tuneCutoffs([rec("problem", "tune", "words", [["A", 0.8], ["X", 0.7]], { A: 2 })]);
        expect(result.cutoffs.possible).toBe(0.75);
    });

    it("gives no strong cut-off when no score reaches 90% labeled", () => {
        const result = tuneCutoffs([rec("problem", "tune", "words", [["X", 0.9], ["A", 0.8]], { A: 2 })]);
        expect(result.cutoffs).toEqual({ possible: 0.8, strong: null });
    });

    it("refuses a run with no words searches to tune on", () => {
        expect(() => tuneCutoffs([rec("part", "tune", "part", [["P", 1]], { P: 2 })])).toThrow(/No words searches/);
    });
});

describe("compareRuns", () => {
    function run(found: number, quiet: number, ranked = "A"): RunFile {
        const s = { problem: 10, hit3: 5, ndcg5: 0.5, found, noise: 1, none: 4, quiet, part: 2, exact: 2 };
        return {
            format: 1, label: "x", ranAt: "", dataAsOf: "d", embeddingModel: "m", goldenVersion: 2, unreviewed: 0,
            cutoffs: CUT, queries: [{ ...rec("none", "test", "none", []), id: "q", ranked: [{ campaign: ranked, score: 1, grade: 0 }] }],
            summary: { test: s, tune: s },
        };
    }

    it("adopts when right holds and found drops by at most one", () => {
        expect(compareRuns(run(8, 1), run(7, 3)).adopt).toBe(true);
        expect(compareRuns(run(8, 1), run(8, 1)).adopt).toBe(true);
    });

    it("keeps the old cut-offs when found drops by two, or right drops", () => {
        expect(compareRuns(run(8, 1), run(6, 4)).adopt).toBe(false);
        expect(compareRuns(run(8, 2), run(8, 1)).adopt).toBe(false);
    });

    it("warns when the ranking itself changed", () => {
        expect(compareRuns(run(8, 1), run(8, 1, "B")).warnings).toEqual([expect.stringMatching(/^1 search ranked in a different order/)]);
    });
});

describe("labelProblems", () => {
    const golden = parseGolden({
        version: 2, dataAsOf: "2026-12-08", queries: [
            { kind: "problem", split: "tune", vehicle: ACCORD, query: "stalls", relevant: { A: 2, B: 1 }, reviewed: false },
            { kind: "none", split: "tune", vehicle: { ...ACCORD, year: 1999 }, query: "stalls", relevant: {}, reviewed: false },
        ],
    });

    it("flags labels that no longer cover the vehicle, and unknown vehicles", () => {
        const problems = labelProblems(golden, (k) => k === "HONDA|ACCORD|2018", () => new Set(["A"]));
        expect(problems).toEqual([
            "HONDA|ACCORD|2018 :: stalls: B no longer covers this vehicle",
            "HONDA|ACCORD|1999 :: stalls: vehicle not in the loaded data",
        ]);
    });
});

describe("parseGolden", () => {
    const base = { kind: "problem", split: "tune", vehicle: ACCORD, query: "stalls", relevant: { A: 2 }, reviewed: false };
    const golden = (queries: unknown[]) => ({ version: 2, dataAsOf: "2026-12-08", queries });

    it("accepts the real golden set, with unique ids", () => {
        const g = parseGolden(JSON.parse(readFileSync(new URL("../../eval/golden.json", import.meta.url), "utf8")));
        expect(new Set(g.queries.map(queryId)).size).toBe(g.queries.length);
    });

    it("rejects bad grades, labeled none entries and duplicates", () => {
        expect(() => parseGolden(golden([{ ...base, relevant: { A: 3 } }]))).toThrow(/grades/);
        expect(() => parseGolden(golden([{ ...base, kind: "none" }]))).toThrow(/only "none"/);
        expect(() => parseGolden(golden([{ ...base, relevant: {} }]))).toThrow(/only "none"/);
        expect(() => parseGolden(golden([base, base]))).toThrow(/duplicate/);
        expect(() => parseGolden({ queries: [] })).toThrow(/version/);
    });
});
