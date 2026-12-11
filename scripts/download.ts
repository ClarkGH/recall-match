// pnpm ingest:download — fetches the NHTSA zip into data/ (docs/specs/ingest.md, R1–R2).
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { byteCap } from "./lib/byte-cap.ts";
import { MAX_DOWNLOAD_BYTES, META_PATH, SOURCE_URL, ZIP_PATH, type DownloadMeta } from "./lib/source.ts";

async function download() {
    if (!SOURCE_URL.startsWith("https://")) throw new Error("SOURCE_URL must be HTTPS");

    // A redirect could move us off HTTPS or off NHTSA's host; refuse it.
    const res = await fetch(SOURCE_URL, { redirect: "error" });
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);

    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_DOWNLOAD_BYTES) throw new Error(`Server says ${declared} bytes; cap is ${MAX_DOWNLOAD_BYTES}`);

    const lastModified = res.headers.get("last-modified");
    const dataAsOf = lastModified ? new Date(lastModified) : null;
    if (!dataAsOf || Number.isNaN(dataAsOf.getTime())) throw new Error("No usable Last-Modified header; dataAsOf would be unknown");

    await mkdir(dirname(ZIP_PATH), { recursive: true });
    const partial = `${ZIP_PATH}.partial`;
    const cap = byteCap(MAX_DOWNLOAD_BYTES, "Download");
    try {
        await pipeline(Readable.fromWeb(res.body as NodeReadableStream), cap, createWriteStream(partial));
        await rename(partial, ZIP_PATH);
    } catch (err) {
        await rm(partial, { force: true });
        throw err;
    }

    const meta: DownloadMeta = { dataAsOf: dataAsOf.toISOString(), downloadedAt: new Date().toISOString(), bytes: cap.bytes() };
    await writeFile(META_PATH, `${JSON.stringify(meta, null, 2)}\n`);
    console.log(`Saved ${(meta.bytes / 1024 / 1024).toFixed(1)} MB, data as of ${meta.dataAsOf}`);
}

download().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
