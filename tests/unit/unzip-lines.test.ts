import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { byteCap } from "../../scripts/lib/byte-cap.ts";
import { unzipLines } from "../../scripts/lib/unzip-lines.ts";

async function collect(lines: AsyncIterable<string>) {
    const out: string[] = [];
    for await (const line of lines) out.push(line);
    return out;
}

describe("byteCap", () => {
    it("passes data at the limit", async () => {
        const cap = byteCap(6, "test");
        await pipeline(Readable.from([Buffer.from("abc"), Buffer.from("def")]), cap, async function* (source) {
            for await (const _ of source) yield;
        });
        expect(cap.bytes()).toBe(6);
    });

    it("errors one byte past the limit", async () => {
        const run = pipeline(Readable.from([Buffer.from("abc"), Buffer.from("defg")]), byteCap(6, "test"), async function* (source) {
            for await (const _ of source) yield;
        });
        await expect(run).rejects.toThrow(/test is over the 6-byte cap/);
    });
});

describe("unzipLines", () => {
    let dir: string;
    let zipPath: string;

    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), "unzip-lines-"));
        writeFileSync(join(dir, "wanted.txt"), "one\r\ntwo\r\nthree\r\n");
        writeFileSync(join(dir, "other.txt"), "never read\n");
        zipPath = join(dir, "test.zip");
        execFileSync("zip", ["-q", "-j", zipPath, join(dir, "wanted.txt"), join(dir, "other.txt")]);
    });

    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it("streams the lines of the named entry only", async () => {
        expect(await collect(unzipLines(zipPath, "wanted.txt", 1000))).toEqual(["one", "two", "three"]);
    });

    it("aborts past the extracted-size cap", async () => {
        await expect(collect(unzipLines(zipPath, "wanted.txt", 5))).rejects.toThrow(/over the 5-byte cap/);
    });

    it("fails when the entry is missing", async () => {
        await expect(collect(unzipLines(zipPath, "missing.txt", 1000))).rejects.toThrow(/unzip exited with code 11/);
    });

    it("fails when the zip is missing", async () => {
        await expect(collect(unzipLines(join(dir, "nope.zip"), "wanted.txt", 1000))).rejects.toThrow(/unzip exited/);
    });

    it("stops unzip when the reader quits early", async () => {
        for await (const line of unzipLines(zipPath, "wanted.txt", 1000)) {
            expect(line).toBe("one");
            break;
        }
    });
});
