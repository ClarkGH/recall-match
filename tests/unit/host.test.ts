// requests must be addressed to localhost (DNS rebinding).
import { describe, expect, it } from "vitest";
import { isAllowedHost, isLocalHost, parsePublicHosts } from "../../server/utils/host.ts";

describe("isLocalHost", () => {
    it.each(["localhost", "localhost:3000", "127.0.0.1:3000", "[::1]:3000", "[::1]", "LOCALHOST:3100", " localhost:3000 "])(
        "accepts %s",
        (header) => {
            expect(isLocalHost(header)).toBe(true);
        },
    );

    it.each([
        ["no header", undefined],
        ["empty", ""],
        ["a rebinding domain", "evil.example:3000"],
        ["a lookalike subdomain", "localhost.evil.example:3000"],
        ["a LAN address", "192.168.1.20:3000"],
        ["all interfaces", "0.0.0.0:3000"],
        ["junk after the port", "localhost:3000@evil.example"],
        ["a non-numeric port", "localhost:abc"],
        ["an unclosed IPv6 bracket", "[::1:3000"],
        ["another IPv6 address", "[::2]:3000"],
    ])("rejects %s", (_name, header) => {
        expect(isLocalHost(header)).toBe(false);
    });
});

describe("isAllowedHost", () => {
    const hosts = parsePublicHosts(" Recall-Match-123.us-central1.run.app , ");

    it("accepts localhost and the configured host names, any case, with or without a port", () => {
        expect(hosts).toEqual(["recall-match-123.us-central1.run.app"]);
        for (const header of ["localhost:3000", "recall-match-123.us-central1.run.app", "RECALL-MATCH-123.us-central1.run.app:443"]) {
            expect(isAllowedHost(header, hosts)).toBe(true);
        }
    });

    it("rejects other hosts, lookalikes and junk", () => {
        for (const header of [undefined, "evil.example", "x.recall-match-123.us-central1.run.app", "recall-match-123.us-central1.run.app.evil.example", "recall-match-123.us-central1.run.app@evil.example", "run.app"]) {
            expect(isAllowedHost(header, hosts)).toBe(false);
        }
    });

    it("is localhost only with nothing configured", () => {
        expect(isAllowedHost("recall-match-123.us-central1.run.app", parsePublicHosts(""))).toBe(false);
    });
});
