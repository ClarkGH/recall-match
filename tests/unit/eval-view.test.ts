import { describe, expect, it } from "vitest";
import type { QueryRecord, RunFile } from "../../shared/types/eval.ts";
import { parseRunFile } from "../../shared/utils/eval-compare.ts";
import {
    componentLabel, defaultPair, filterRows, joinRuns, newestFirst, passed, type RowFilter, type ViewerRun,
} from "../../shared/utils/eval-view.ts";

function query(id: string, metrics: QueryRecord["metrics"], shown: string[] = [], over: Partial<QueryRecord> = {}): QueryRecord {
    return { id, kind: "problem", split: "test", via: "words", expected: { A: 2 }, ranked: [], shown, metrics, ...over };
}

function run(file: string, ranAt: string, queries: QueryRecord[] = []): ViewerRun {
    const s = { problem: 0, hit3: 0, ndcg5: 0, found: 0, noise: 0, none: 0, quiet: 0, part: 0, exact: 0 };
    return {
        file, format: 1, label: file, ranAt, dataAsOf: "", embeddingModel: "", goldenVersion: 2, unreviewed: 0,
        cutoffs: { possible: 0.65, strong: 0.78 }, queries, summary: { test: s, tune: s },
    };
}

const found = { hit3: true, ndcg5: 1, found: true, noise: 0 };
const missed = { hit3: false, ndcg5: 0, found: false, noise: 1 };
const ALL: RowFilter = { split: "all", kind: "all", onlyDiffer: false, onlyFails: false };

describe("passed", () => {
    it("follows W1 for each kind", () => {
        expect(passed(query("q", found))).toBe(true);
        expect(passed(query("q", missed))).toBe(false);
        expect(passed(query("q", { quiet: false }, [], { kind: "none" }))).toBe(false);
        expect(passed(query("q", { exact: true }, [], { kind: "part" }))).toBe(true);
    });
});

describe("defaultPair", () => {
    it("picks the second-newest as A and the newest as B", () => {
        const runs = [run("b.json", "2026-12-11T10:00:00Z"), run("c.json", "2026-12-12T09:00:00Z"), run("a.json", "2026-12-10T10:00:00Z")];
        expect(defaultPair(runs)).toEqual({ a: "b.json", b: "c.json" });
        expect(newestFirst(runs).map((r) => r.file)).toEqual(["c.json", "b.json", "a.json"]);
    });

    it("shows one run as B alone, and nothing with no runs", () => {
        expect(defaultPair([run("a.json", "2026-12-10T10:00:00Z")])).toEqual({ a: undefined, b: "a.json" });
        expect(defaultPair([])).toEqual({ a: undefined, b: undefined });
    });
});

describe("joinRuns", () => {
    const id = "HONDA|ACCORD|2018 :: engine stalls";

    it("joins by search, B's order first, then searches only A has", () => {
        const a = run("a.json", "1", [query("X|Y|2020 :: only in a", found), query(id, missed)]);
        const b = run("b.json", "2", [query(id, found)]);
        const rows = joinRuns(a, b);
        expect(rows.map((r) => [r.vehicle, r.query, !!r.a, !!r.b])).toEqual([
            ["2018 HONDA ACCORD", "engine stalls", true, true],
            ["2020 X Y", "only in a", true, false],
        ]);
    });

    it("works with one run", () => {
        expect(joinRuns(undefined, run("b.json", "2", [query(id, found)]))).toHaveLength(1);
        expect(joinRuns(undefined, undefined)).toEqual([]);
    });
});

describe("filterRows", () => {
    const a = run("a.json", "1", [
        query("M|A|1 :: same", found, ["A"]),
        query("M|A|1 :: changed", found, ["A", "X"]),
        query("M|A|1 :: fails", missed, ["X"], { split: "tune" }),
        query("M|A|1 :: none", { quiet: true }, [], { kind: "none", expected: {} }),
    ]);
    const b = run("b.json", "2", [
        query("M|A|1 :: same", found, ["A"]),
        query("M|A|1 :: changed", found, ["A"]),
        query("M|A|1 :: fails", missed, ["X"], { split: "tune" }),
        query("M|A|1 :: none", { quiet: true }, [], { kind: "none", expected: {} }),
        query("M|A|1 :: new", found, ["A"]),
    ]);
    const rows = joinRuns(a, b);
    const queries = (f: Partial<RowFilter>) => filterRows(rows, { ...ALL, ...f }).map((r) => r.query);

    it("keeps everything with no filter", () => {
        expect(queries({})).toHaveLength(5);
    });

    it("filters by split and kind", () => {
        expect(queries({ split: "tune" })).toEqual(["fails"]);
        expect(queries({ kind: "none" })).toEqual(["none"]);
    });

    it("only where A and B differ: different recalls shown, or a search in one run only", () => {
        expect(queries({ onlyDiffer: true })).toEqual(["changed", "new"]);
    });

    it("only fails: either run failed", () => {
        expect(queries({ onlyFails: true })).toEqual(["fails"]);
    });
});

describe("componentLabel", () => {
    it("reads NHTSA's component path as plain words", () => {
        expect(componentLabel("SERVICE BRAKES, HYDRAULIC:FOUNDATION COMPONENTS")).toBe("Service brakes, hydraulic › foundation components");
    });
});

describe("parseRunFile", () => {
    it("rejects anything that isn't a run file", () => {
        expect(() => parseRunFile({ format: 2 }, "x.json")).toThrow(/x.json is not a run file/);
        expect(() => parseRunFile(null, "x.json")).toThrow();
        const ok: RunFile = run("a.json", "1");
        expect(parseRunFile(ok, "a.json")).toBe(ok);
    });
});
