import { describe, expect, it } from "vitest";
import type { MatchGroup } from "../../scripts/lib/group.ts";
import { checkPartLabels, findPartCampaigns, type GoldenQuery } from "../../scripts/lib/part-label-check.ts";

const ACCORD = { make: "HONDA", model: "ACCORD", year: 2018 };

function unit(campaign: string, vehicles: string[], keys: string[]): MatchGroup {
    return {
        id: `${campaign}:X`, campaign, component: "X",
        vehicleKeys: new Set(vehicles), partNumbersRaw: new Set(), partKeys: new Set(keys),
    };
}

const MATCHES = [
    unit("20V314000", ["HONDA|ACCORD|2018", "HONDA|CIVIC|2018"], ["17045T5RA00"]),
    unit("20V373000", ["TOYOTA|RAV4|2019"], ["442500R011"]),
];

describe("findPartCampaigns", () => {
    it("finds a recall by part number however it is typed", () => {
        expect(findPartCampaigns(MATCHES, ACCORD, "17045-t5r-a00")).toEqual(["20V314000"]);
    });

    it("never returns another vehicle's recall", () => {
        expect(findPartCampaigns(MATCHES, ACCORD, "44250-0R011")).toEqual([]);
    });
});

describe("checkPartLabels", () => {
    const query = (kind: GoldenQuery["kind"], text: string, relevant: Record<string, number> = {}): GoldenQuery =>
        ({ kind, vehicle: ACCORD, query: text, relevant });

    it("passes when found campaigns equal the labels", () => {
        const [check] = checkPartLabels([query("part", "17045-T5R-A00", { "20V314000": 2 })], MATCHES);
        expect(check).toMatchObject({ ok: true, found: ["20V314000"] });
    });

    it("fails on a missing or an extra campaign", () => {
        const checks = checkPartLabels([
            query("part", "17045-T5R-A00", { "20V314000": 2, "99V000000": 2 }),
            query("part", "17045-T5R-A00", {}),
        ], MATCHES);
        expect(checks.map((c) => c.ok)).toEqual([false, false]);
    });

    it("checks part-like none entries and skips words", () => {
        const checks = checkPartLabels([query("none", "44250-0R011"), query("none", "brakes feel soft"), query("problem", "stalls")], MATCHES);
        expect(checks).toHaveLength(1);
        expect(checks[0]!.ok).toBe(true);
    });
});
