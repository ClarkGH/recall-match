import { describe, expect, it } from "vitest";
import { createTokenLimiter, hashToken, originAllowed, parseTokenConfig, tokenName } from "../../server/utils/mcp-access.ts";

const tokens = parseTokenConfig(`alice:${hashToken("secret-a")}, bob:${hashToken("secret-b")}`);

describe("parseTokenConfig", () => {
    it("reads named hashes and skips blanks", () => {
        expect(tokens.map((t) => t.name)).toEqual(["alice", "bob"]);
        expect(parseTokenConfig("")).toEqual([]);
        expect(parseTokenConfig(" , ")).toEqual([]);
    });

    it("refuses malformed entries rather than dropping them", () => {
        expect(() => parseTokenConfig("alice")).toThrow(/name:sha256hex/);
        expect(() => parseTokenConfig("alice:abc")).toThrow();
        expect(() => parseTokenConfig(`bad name:${hashToken("x")}`)).toThrow();
        expect(() => parseTokenConfig(`a:${hashToken("x")}:extra`)).toThrow();
        expect(() => parseTokenConfig(`a:${hashToken("x").toUpperCase()}`)).toThrow();
    });
});

describe("tokenName", () => {
    it("names the token behind a valid bearer header, any scheme case", () => {
        expect(tokenName("Bearer secret-a", tokens)).toBe("alice");
        expect(tokenName("bearer secret-b", tokens)).toBe("bob");
    });

    it("refuses missing, wrong, malformed and over-long tokens", () => {
        for (const header of [undefined, "", "Bearer", "Bearer ", "Basic secret-a", "Bearer secret-c", "Bearer secret-a extra", `Bearer ${"x".repeat(201)}`]) {
            expect(tokenName(header, tokens)).toBeNull();
        }
    });

    it("refuses everything with no tokens configured", () => {
        expect(tokenName("Bearer secret-a", [])).toBeNull();
    });
});

describe("originAllowed", () => {
    it("allows no Origin (non-browser clients) and listed ones only", () => {
        expect(originAllowed(undefined, [])).toBe(true);
        expect(originAllowed("https://evil.example", [])).toBe(false);
        expect(originAllowed("https://ok.example", ["https://ok.example"])).toBe(true);
        expect(originAllowed("null", [])).toBe(false);
    });
});

describe("createTokenLimiter", () => {
    it("allows N calls a minute per token, then says when to retry", () => {
        let t = new Date("2026-12-12T10:00:00Z").getTime();
        const limiter = createTokenLimiter({ perMinute: 2, now: () => new Date(t) });
        expect(limiter.call("alice").ok).toBe(true);
        t += 10_000;
        expect(limiter.call("alice").ok).toBe(true);
        expect(limiter.call("alice")).toEqual({ ok: false, message: expect.stringMatching(/2 calls a minute.*50 seconds/) as string });
        expect(limiter.call("bob").ok).toBe(true);
        t += 50_001;
        expect(limiter.call("alice").ok).toBe(true);
    });

    it("allows N words searches a day per token, reset at midnight UTC", () => {
        let now = new Date("2026-12-12T23:59:00Z");
        const limiter = createTokenLimiter({ wordsPerDay: 1, now: () => now });
        expect(limiter.words("alice").ok).toBe(true);
        expect(limiter.words("alice")).toMatchObject({ ok: false, message: expect.stringMatching(/1 plain-words searches today/) as string });
        now = new Date("2026-12-13T00:00:00Z");
        expect(limiter.words("alice").ok).toBe(true);
    });
});
