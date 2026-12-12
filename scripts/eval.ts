// pnpm eval check | run --label <name> [--possible n --strong n|none] | tune <run> | compare <a> <b> | campaigns
// Commands and rules: docs/specs/eval.md.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MongoClient, type Db } from "mongodb";
import OpenAI from "openai";
import { pct, summaryRows } from "../shared/utils/eval-compare.ts";
import { MATCH_CUTOFFS, type Cutoffs } from "../shared/utils/match-strength.ts";
import { compareRuns, parseGolden, rescore, rightCount, STRONG_PRECISION, summarize, tuneCutoffs } from "./lib/eval-metrics.ts";
import { campaignNames, checkLabels, readRun, readRuns, runEval, writeRun } from "./lib/eval-run.ts";

const GOLDEN_PATH = new URL("../eval/golden.json", import.meta.url);
const RUNS_DIR = fileURLToPath(new URL("../eval/runs", import.meta.url));
const CAMPAIGNS_PATH = new URL("../eval/campaigns.json", import.meta.url);

async function withDb<T>(dbName: string | undefined, use: (db: Db) => Promise<T>) {
    const uri = process.env.NUXT_MONGODB_URI;
    if (!uri) throw new Error("Missing NUXT_MONGODB_URI. Copy .env.example to .env and fill it in.");
    const client = new MongoClient(uri);
    try {
        await client.connect();
        return await use(dbName ? client.db(dbName) : client.db());
    } finally {
        await client.close();
    }
}

function parseCutoff(name: string, value: string | undefined, fallback: number | null) {
    if (value === undefined) return fallback;
    if (name === "strong" && value === "none") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`--${name} must be a score from 0 to 1${name === "strong" ? ", or \"none\"" : ""}`);
    return n;
}

const showCutoffs = (c: Cutoffs) => `possible ${c.possible}, strong ${c.strong ?? "none"}`;

async function check(golden: ReturnType<typeof parseGolden>, dbName: string | undefined) {
    const problems = await withDb(dbName, (db) => checkLabels(db, golden));
    for (const p of problems) console.log(`FAIL ${p}`);
    console.log(`Label check: ${problems.length ? `${problems.length} problems` : "ok"} (${golden.queries.length} queries, golden dataAsOf ${golden.dataAsOf}).`);
    return problems.length === 0;
}

async function run(label: string | undefined, cutoffs: Cutoffs, dbName: string | undefined) {
    if (!label) throw new Error("run needs --label <name>");
    const openaiKey = process.env.NUXT_OPENAI_KEY;
    if (!openaiKey) throw new Error("Missing NUXT_OPENAI_KEY. Copy .env.example to .env and fill it in.");
    const golden = parseGolden(JSON.parse(await readFile(GOLDEN_PATH, "utf8")));
    if (!(await check(golden, dbName))) throw new Error("Fix the failing labels first (docs/runbook.md)");

    const openai = new OpenAI({ apiKey: openaiKey, maxRetries: 4, timeout: 60_000 });
    const result = await withDb(dbName, (db) => runEval(db, openai, golden, cutoffs, label));
    const path = await writeRun(RUNS_DIR, result);
    console.log(`\n${showCutoffs(cutoffs)}; data as of ${result.dataAsOf}; ${result.unreviewed} labels unreviewed.`);
    console.table({ test: summaryRows(result.summary.test), tune: summaryRows(result.summary.tune) });
    console.log(`Saved ${path}`);
}

async function tune(path: string | undefined) {
    if (!path) throw new Error("tune needs a run file");
    const saved = await readRun(path);
    const tuned = tuneCutoffs(saved.queries);
    const before = summarize(rescore(saved.queries, saved.cutoffs), "tune");
    console.log(`Run's cut-offs (${showCutoffs(saved.cutoffs)}): ${pct(rightCount(before), before.problem + before.none)} tune searches right.`);
    console.log(`Tuned (${showCutoffs(tuned.cutoffs)}): ${pct(tuned.right, tuned.of)} tune searches right.`);
    console.log(tuned.cutoffs.strong === null
        ? `No score reaches ${100 * STRONG_PRECISION}% labeled among shown tune results, so nothing would say "Strong match".`
        : `Strong: ${tuned.strongShown} shown tune results at or above it, ${Math.round(100 * tuned.strongPrecision!)}% labeled.`);
    console.log(`\nNext: pnpm eval run --label tuned --possible ${tuned.cutoffs.possible} --strong ${tuned.cutoffs.strong ?? "none"}`);
}

async function compare(pathA: string | undefined, pathB: string | undefined) {
    if (!pathA || !pathB) throw new Error("compare needs two run files");
    const [a, b] = await Promise.all([readRun(pathA), readRun(pathB)]);
    console.log(`A: ${a.label} (${showCutoffs(a.cutoffs)})\nB: ${b.label} (${showCutoffs(b.cutoffs)})\n`);
    const ra = summaryRows(a.summary.test);
    const rb = summaryRows(b.summary.test);
    console.table(Object.fromEntries(Object.keys(ra).map((k) => [k, { A: ra[k as keyof typeof ra], B: rb[k as keyof typeof rb] }])));
    const result = compareRuns(a, b);
    for (const w of result.warnings) console.log(`Warning: ${w}`);
    for (const r of result.reasons) console.log(r);
    console.log(result.adopt ? "\nAdopt B's cut-offs." : "\nKeep A's cut-offs.");
}

// Regenerated whole each time: it's derived from the runs and the loaded data.
async function campaigns(dbName: string | undefined) {
    const runs = await readRuns(RUNS_DIR);
    const names = await withDb(dbName, (db) => campaignNames(db, runs));
    await writeFile(CAMPAIGNS_PATH, `${JSON.stringify(names, null, 2)}\n`);
    console.log(`Wrote names for ${Object.keys(names.campaigns).length} campaigns from ${runs.length} runs to eval/campaigns.json.`);
}

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: { label: { type: "string" }, db: { type: "string" }, possible: { type: "string" }, strong: { type: "string" } },
    });
    if (values.db && !/^[\w.-]{1,64}$/.test(values.db)) throw new Error(`Bad --db "${values.db}": letters, numbers, dot, dash and underscore only`);
    const [command, ...args] = positionals;

    if (command === "check") {
        const golden = parseGolden(JSON.parse(await readFile(GOLDEN_PATH, "utf8")));
        if (!(await check(golden, values.db))) process.exitCode = 1;
    } else if (command === "run") {
        const cutoffs = {
            possible: parseCutoff("possible", values.possible, MATCH_CUTOFFS.possible)!,
            strong: parseCutoff("strong", values.strong, MATCH_CUTOFFS.strong),
        };
        if (cutoffs.strong !== null && cutoffs.strong < cutoffs.possible) throw new Error("--strong can't be below --possible");
        await run(values.label, cutoffs, values.db);
    } else if (command === "tune") await tune(args[0]);
    else if (command === "compare") await compare(args[0], args[1]);
    else if (command === "campaigns") await campaigns(values.db);
    else throw new Error("Usage: pnpm eval check | run --label <name> | tune <run> | compare <a> <b> | campaigns");
}

main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
