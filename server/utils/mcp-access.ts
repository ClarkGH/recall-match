// MCP access rules A1–A3 and A5 (docs/specs/mcp.md), without h3 or the SDK.
import { createHash, timingSafeEqual } from "node:crypto";

export const MCP_CALLS_PER_MINUTE = 10;
export const MCP_WORDS_PER_DAY = 100;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const TOKEN_NAME = /^[\w.-]{1,40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export type TokenEntry = { name: string; hash: Buffer };

// "name:sha256hex,…". A malformed entry throws: a typo shouldn't silently lock someone out.
export function parseTokenConfig(config: string): TokenEntry[] {
    return config.split(",").map((s) => s.trim()).filter(Boolean).map((entry) => {
        const [name = "", hash = "", extra] = entry.split(":");
        if (!TOKEN_NAME.test(name) || !SHA256_HEX.test(hash) || extra !== undefined) {
            throw new Error("NUXT_MCP_TOKENS entries must be name:sha256hex (from pnpm mcp:token)");
        }
        return { name, hash: Buffer.from(hash, "hex") };
    });
}

// A1 + A2. Returns the token's name, or null. Hashing first makes every compare the
// same length, and every entry is compared, so timing says nothing about which matched.
export function tokenName(authorization: string | undefined, tokens: TokenEntry[]) {
    const match = /^Bearer ([\x21-\x7e]{1,200})$/i.exec(authorization?.trim() ?? "");
    if (!match) return null;
    const given = Buffer.from(hashToken(match[1]!), "hex");
    let found: string | null = null;
    for (const t of tokens) if (timingSafeEqual(given, t.hash)) found ??= t.name;
    return found;
}

// A5: MCP clients aren't browsers and send no Origin; a browser page always does.
export const originAllowed = (origin: string | undefined, allowed: readonly string[]) => origin === undefined || allowed.includes(origin);

export type LimitCheck = { ok: true } | { ok: false; message: string };

// A3. In memory, so the service runs as one instance.
export function createTokenLimiter({
    perMinute = MCP_CALLS_PER_MINUTE,
    wordsPerDay = MCP_WORDS_PER_DAY,
    now = () => new Date(),
} = {}) {
    const calls = new Map<string, number[]>();
    const words = new Map<string, { day: string; count: number }>();
    return {
        call(name: string): LimitCheck {
            const t = now().getTime();
            const recent = (calls.get(name) ?? []).filter((at) => at > t - 60_000);
            if (recent.length >= perMinute) {
                const seconds = Math.max(1, Math.ceil((recent[0]! + 60_000 - t) / 1000));
                calls.set(name, recent);
                return { ok: false, message: `Limit reached: ${perMinute} calls a minute for this token. Try again in ${seconds} seconds.` };
            }
            recent.push(t);
            calls.set(name, recent);
            return { ok: true };
        },
        words(name: string): LimitCheck {
            const day = now().toISOString().slice(0, 10);
            const used = words.get(name);
            const count = used?.day === day ? used.count : 0;
            if (count >= wordsPerDay) {
                return { ok: false, message: `Limit reached: ${wordsPerDay} plain-words searches today for this token. Part-number searches still work; the limit resets at midnight UTC.` };
            }
            words.set(name, { day, count: count + 1 });
            return { ok: true };
        },
    };
}

export type TokenLimiter = ReturnType<typeof createTokenLimiter>;
