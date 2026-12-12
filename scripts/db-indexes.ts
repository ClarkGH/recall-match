// pnpm db:indexes — creates the part-number and vector indexes on NUXT_MONGODB_URI's database,
// for a copy restored with mongorestore (docs/runbook.md#deploy). Safe to run again.
import { MongoClient } from "mongodb";
import { collections, ensurePartIndex, ensureVectorIndex, readMeta } from "./lib/store.ts";

const uri = process.env.NUXT_MONGODB_URI;
if (!uri) {
    console.error("Missing NUXT_MONGODB_URI.");
    process.exit(1);
}

const client = new MongoClient(uri);
try {
    await client.connect();
    const db = client.db();
    const cols = collections(db);
    const meta = await readMeta(cols);
    if (meta?.status !== "complete") throw new Error(`No complete load in "${db.databaseName}"; restore the data first`);
    await ensurePartIndex(cols);
    await ensureVectorIndex(cols);
    console.log(`Indexes ready in "${db.databaseName}" (data as of ${meta.dataAsOf.toISOString()}).`);
} catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
} finally {
    await client.close();
}
