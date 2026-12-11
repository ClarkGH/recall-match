// Stands in for /v1/embeddings so tests run without a key or network. From
// VectorRAGNuxt: hashed character trigrams, normalized. Similar spellings land
// close together; it says nothing about real match quality.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { EMBEDDING_DIMENSIONS } from "../../shared/utils/embedding.ts";

export function fakeVector(text: string): number[] {
    const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    const padded = `  ${text.toLowerCase()}  `;
    for (let i = 0; i < padded.length - 2; i++) {
        let h = 2166136261;
        for (const c of padded.slice(i, i + 3)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
        const slot = (h >>> 0) % EMBEDDING_DIMENSIONS;
        v[slot] = (v[slot] ?? 0) + 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
}

// `code` is OpenAI's error code, such as "insufficient_quota".
export type FailurePlan = { afterCalls: number; status: number; message: string; code?: string };

export type FakeOpenAI = {
    baseURL: string;
    calls: () => number;
    // Texts embedded across all calls.
    inputs: () => number;
    // From call number `afterCalls + 1` on, reply with an error; null stops failing.
    failWith: (plan: FailurePlan | null) => void;
    close: () => Promise<void>;
};

export async function startFakeOpenAI(): Promise<FakeOpenAI> {
    let calls = 0;
    let inputs = 0;
    let failure: FailurePlan | null = null;
    const json = (res: ServerResponse, body: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
    };

    const server = createServer((req, res) => {
        let body = "";
        req.on("data", (chunk: Buffer) => (body += chunk));
        req.on("end", () => {
            if (req.method !== "POST" || !req.url?.endsWith("/embeddings")) {
                res.writeHead(404).end();
                return;
            }
            calls++;
            if (failure && calls > failure.afterCalls) {
                json(res, { error: { message: failure.message, type: "requests", code: failure.code ?? null } }, failure.status);
                return;
            }
            const { input, model } = JSON.parse(body) as { input: string | string[]; model: string };
            const texts = Array.isArray(input) ? input : [input];
            inputs += texts.length;
            json(res, {
                object: "list",
                model,
                data: texts.map((text, index) => ({ object: "embedding", index, embedding: fakeVector(text) })),
                usage: { prompt_tokens: 0, total_tokens: 0 },
            });
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
        baseURL: `http://127.0.0.1:${port}/v1`,
        calls: () => calls,
        inputs: () => inputs,
        failWith: (plan) => {
            failure = plan;
        },
        close: () => new Promise((resolve) => server.close(() => resolve())),
    };
}
