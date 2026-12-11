import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { byteCap } from "./byte-cap.ts";

// R3: reads one named entry, streamed; nothing from the archive touches disk.
// Arguments go as an array, so no shell ever sees the paths.
export async function* unzipLines(zipPath: string, entry: string, maxBytes: number): AsyncGenerator<string> {
    const child = spawn("unzip", ["-p", zipPath, entry], { stdio: ["ignore", "pipe", "pipe"] });

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 2000) stderr += chunk.toString();
    });
    let spawnError: Error | undefined;
    const closed = new Promise<number | null>((resolve) => {
        child.once("error", (err) => {
            spawnError = err;
            resolve(null);
        });
        child.once("close", resolve);
    });

    const capped = byteCap(maxBytes, `${entry} (extracted)`);
    const piping = pipeline(child.stdout, capped);
    piping.catch(() => {}); // awaited after the loop; this stops an early unhandled rejection
    const lines = createInterface({ input: capped, crlfDelay: Infinity });

    try {
        for await (const line of lines) yield line;
        await piping;
    } finally {
        if (child.exitCode === null) child.kill();
    }

    const code = await closed;
    if (spawnError) throw new Error(`Could not run unzip (${spawnError.message}); is it on the PATH?`);
    if (code !== 0) throw new Error(`unzip exited with code ${code}: ${stderr.trim()}`);
}
