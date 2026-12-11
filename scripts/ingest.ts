// pnpm ingest [--dry-run] [--db name] — loads the NHTSA recall file (docs/specs/ingest.md).
// A run stopped by OpenAI's quota stays "running"; run it again to resume.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { MongoClient } from "mongodb";
import OpenAI from "openai";
import { embedMissing, EmbeddingStoppedError } from "./lib/embed.ts";
import { embeddingText, textHash } from "./lib/embedding-text.ts";
import type { MatchGroup } from "./lib/group.ts";
import { checkPartLabels, type GoldenQuery } from "./lib/part-label-check.ts";
import { readRecalls, type ReadResult } from "./lib/read-recalls.ts";
import { MAX_EXTRACTED_BYTES, META_PATH, ZIP_ENTRY, ZIP_PATH, type DownloadMeta } from "./lib/source.ts";
import {
    beginRun, collections, ensurePartIndex, ensureVectorIndex, finishRun, writeCampaigns, writeMatches,
} from "./lib/store.ts";
import { unzipLines } from "./lib/unzip-lines.ts";

const SAMPLE_SIZE = 20;
const GOLDEN_PATH = new URL("../eval/golden.json", import.meta.url);

async function readDownloadMeta(): Promise<DownloadMeta> {
    try {
        return JSON.parse(await readFile(META_PATH, "utf8")) as DownloadMeta;
    } catch {
        throw new Error("No downloaded data; run pnpm ingest:download first");
    }
}

function counts(read: ReadResult) {
    const units = [...read.matches.values()];
    const texts = new Set<string>();
    let longest = 0;
    for (const m of units) {
        const c = read.campaigns.get(m.campaign)!;
        const text = embeddingText({ component: m.component, summary: c.summary, consequence: c.consequence });
        texts.add(textHash(text));
        longest = Math.max(longest, text.length);
    }
    const withParts = units.filter((m) => m.partNumbersRaw.size > 0);
    return {
        "Rows in the file": read.rows,
        "Rows with a wrong field count": read.badRows,
        "Vehicle rows, 2015–2025": read.inScope,
        "Campaigns": read.campaigns.size,
        "Search units (campaign × component)": units.length,
        "Unique embedding texts": texts.size,
        "Longest embedding text (characters)": longest,
        "Campaign field conflicts (first wins)": read.campaignConflicts,
        "Units with part numbers": withParts.length,
        "Units with part numbers but no keys": withParts.filter((m) => m.partKeys.size === 0).length,
        "Distinct part keys": new Set(units.flatMap((m) => [...m.partKeys])).size,
    };
}

// Every nth unit with part numbers, so the sample spans the whole file.
function samplePartKeys(matches: MatchGroup[]) {
    const withParts = matches.filter((m) => m.partNumbersRaw.size > 0).sort((a, b) => a.id.localeCompare(b.id));
    const step = Math.max(1, Math.floor(withParts.length / SAMPLE_SIZE));
    return withParts.filter((_, i) => i % step === 0).slice(0, SAMPLE_SIZE);
}

async function dryRun(read: ReadResult) {
    const units = [...read.matches.values()];
    console.log(`\nSample part keys (${SAMPLE_SIZE}), for a person to check:\n`);
    for (const m of samplePartKeys(units)) {
        console.log(`${m.id}`);
        for (const raw of m.partNumbersRaw) console.log(`  raw:  ${JSON.stringify(raw)}`);
        console.log(`  keys: ${[...m.partKeys].join(", ") || "(none)"}\n`);
    }

    const golden = JSON.parse(await readFile(GOLDEN_PATH, "utf8")) as { dataAsOf: string; queries: GoldenQuery[] };
    const checks = checkPartLabels(golden.queries, units);
    console.log(`Golden part labels (golden dataAsOf ${golden.dataAsOf}):`);
    for (const c of checks) {
        const detail = c.ok ? "" : `  expected ${c.expected.join(",") || "nothing"}, found ${c.found.join(",") || "nothing"}`;
        console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.vehicle}  ${c.query}${detail}`);
    }
    const failed = checks.filter((c) => !c.ok).length;
    console.log(`\n${checks.length - failed}/${checks.length} part labels ok.`);
    if (failed) process.exitCode = 1;
}

async function load(read: ReadResult, meta: DownloadMeta, dbName: string | undefined) {
    const uri = process.env.NUXT_MONGODB_URI;
    const openaiKey = process.env.NUXT_OPENAI_KEY;
    const missing = [!uri && "NUXT_MONGODB_URI", !openaiKey && "NUXT_OPENAI_KEY"].filter(Boolean);
    if (!uri || !openaiKey) throw new Error(`Missing ${missing.join(" and ")}. Copy .env.example to .env and fill it in.`);

    const client = new MongoClient(uri);
    const openai = new OpenAI({ apiKey: openaiKey, maxRetries: 4, timeout: 60_000 });
    try {
        await client.connect();
        const db = dbName ? client.db(dbName) : client.db();
        console.log(`\nDatabase: ${db.databaseName}`);
        const cols = collections(db);

        const runId = await beginRun(cols, new Date(meta.dataAsOf));
        await writeCampaigns(cols, read.campaigns.values(), runId);
        const texts = await writeMatches(cols, read.matches.values(), read.campaigns, runId);
        console.log(`Wrote ${read.campaigns.size} campaigns and ${read.matches.size} search docs (${texts.size} unique texts)`);

        let embedded;
        try {
            embedded = await embedMissing(cols, openai, runId, texts);
        } catch (err) {
            if (!(err instanceof EmbeddingStoppedError)) throw err;
            console.log(`${err.message} Search stays off until a run completes.`);
            process.exitCode = 1;
            return;
        }
        console.log(`Embedding: ${embedded.embedded} texts in ${embedded.calls} calls, ${embedded.copied} copied`);

        await ensurePartIndex(cols);
        await ensureVectorIndex(cols);
        const removed = await finishRun(cols, runId, {
            campaigns: read.campaigns.size, matches: read.matches.size, texts: texts.size,
            embedded: embedded.embedded, embeddingCalls: embedded.calls,
        });
        console.log(`Complete. Removed ${removed.removedMatches} stale search docs and ${removed.removedCampaigns} campaigns.`);
    } finally {
        await client.close();
    }
}

async function main() {
    const { values } = parseArgs({ options: { "dry-run": { type: "boolean" }, "db": { type: "string" } } });
    // The name becomes a database name: keep it plain.
    if (values.db && !/^[\w.-]{1,64}$/.test(values.db)) throw new Error(`Bad --db "${values.db}": letters, numbers, dot, dash and underscore only`);

    const started = performance.now();
    const meta = await readDownloadMeta();
    const read = await readRecalls(unzipLines(ZIP_PATH, ZIP_ENTRY, MAX_EXTRACTED_BYTES));
    console.log(`Data as of ${meta.dataAsOf}\n`);
    console.table(counts(read));

    if (values["dry-run"]) await dryRun(read);
    else await load(read, meta, values.db);

    console.log(`${((performance.now() - started) / 1000).toFixed(1)} s, heap ${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(0)} MB.`);
}

main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
