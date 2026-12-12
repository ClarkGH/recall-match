// What the /evals page shows: two runs joined by search, pass rule W1, filters (docs/specs/viewer.md).
import type { CampaignNames, GoldenKind, QueryRecord, RunFile, Split } from "../types/eval.ts";

// `file` is the run's file name: labels can repeat on different days.
export type ViewerRun = RunFile & { file: string };
export type ViewerData = { runs: ViewerRun[]; names: CampaignNames["campaigns"] };

// W1
export function passed(q: QueryRecord) {
    const m = q.metrics;
    if ("found" in m) return m.found;
    if ("quiet" in m) return m.quiet;
    return m.exact;
}

export function newestFirst(runs: ViewerRun[]) {
    return [...runs].sort((x, y) => y.ranAt.localeCompare(x.ranAt) || y.file.localeCompare(x.file));
}

// W3: A = second-newest, B = newest. With one run, it's B alone.
export function defaultPair(runs: ViewerRun[]): { a?: string; b?: string } {
    const [newest, previous] = newestFirst(runs);
    return { a: previous?.file, b: newest?.file };
}

export type ViewRow = {
    id: string;
    vehicle: string;
    query: string;
    kind: GoldenKind;
    split: Split;
    expected: Record<string, number>;
    a?: QueryRecord;
    b?: QueryRecord;
};

// Ids are "MAKE|MODEL|YEAR :: query" (scripts/lib/eval-metrics.ts queryId).
function splitId(id: string) {
    const at = id.indexOf(" :: ");
    const [make = "", model = "", year = ""] = id.slice(0, at).split("|");
    return { vehicle: `${year} ${make} ${model}`, query: id.slice(at + 4) };
}

// B's order first, then searches only A has.
export function joinRuns(a: RunFile | undefined, b: RunFile | undefined): ViewRow[] {
    const inA = new Map(a?.queries.map((q) => [q.id, q]));
    const inB = new Map(b?.queries.map((q) => [q.id, q]));
    const ids = [...new Set([...inB.keys(), ...inA.keys()])];
    return ids.map((id) => {
        const qa = inA.get(id);
        const qb = inB.get(id);
        const q = (qb ?? qa)!;
        return { id, ...splitId(id), kind: q.kind, split: q.split, expected: q.expected, a: qa, b: qb };
    });
}

export type RowFilter = { split: Split | "all"; kind: GoldenKind | "all"; onlyDiffer: boolean; onlyFails: boolean };

// "Differ": one run lacks the search, or the runs show different recalls.
const differ = (r: ViewRow) => !r.a || !r.b || r.a.shown.join() !== r.b.shown.join();

export function filterRows(rows: ViewRow[], f: RowFilter) {
    return rows.filter((r) =>
        (f.split === "all" || r.split === f.split)
        && (f.kind === "all" || r.kind === f.kind)
        && (!f.onlyDiffer || differ(r))
        && (!f.onlyFails || [r.a, r.b].some((q) => q && !passed(q))));
}

// "SERVICE BRAKES, HYDRAULIC:FOUNDATION COMPONENTS" → "Service brakes, hydraulic › foundation components"
export function componentLabel(component: string) {
    const text = component.toLowerCase().split(":").join(" › ");
    return text.charAt(0).toUpperCase() + text.slice(1);
}
