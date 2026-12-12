import { describe, expect, it } from "vitest";
import { collapseToRecalls, isJsonContentType, isOnlyPartNumber, MATCH_MAX_RESULTS, MatchInputError, parseMatchBody } from "../../server/utils/match.ts";
import { buildVehicleCatalog } from "../../server/utils/vehicles.ts";
import { MATCH_CUTOFFS, matchStrength } from "../../shared/utils/match-strength.ts";

const BODY = { make: "HONDA", model: "ACCORD", year: 2018, query: "engine stalls" };

describe("isJsonContentType", () => {
    it("accepts JSON with or without a charset", () => {
        expect(isJsonContentType("application/json")).toBe(true);
        expect(isJsonContentType("Application/JSON; charset=utf-8")).toBe(true);
    });

    it("rejects forms, text and nothing", () => {
        expect(isJsonContentType("application/x-www-form-urlencoded")).toBe(false);
        expect(isJsonContentType("text/plain")).toBe(false);
        expect(isJsonContentType(undefined)).toBe(false);
    });
});

describe("parseMatchBody", () => {
    it("returns the vehicle and the trimmed query", () => {
        expect(parseMatchBody({ ...BODY, query: "  engine stalls " })).toEqual({
            vehicle: { make: "HONDA", model: "ACCORD", year: 2018 },
            query: "engine stalls",
        });
    });

    it.each([
        ["an array", []],
        ["null", null],
        ["a Mongo operator as make", { ...BODY, make: { $ne: "" } }],
        ["an empty model", { ...BODY, model: " " }],
        ["a year as text", { ...BODY, year: "2018" }],
        ["a fractional year", { ...BODY, year: 2018.5 }],
        ["a missing query", { ...BODY, query: undefined }],
        ["a blank query", { ...BODY, query: "   " }],
        ["a query that's too long", { ...BODY, query: "x".repeat(201) }],
    ])("rejects %s", (_, body) => {
        expect(() => parseMatchBody(body)).toThrow(MatchInputError);
    });
});

describe("isOnlyPartNumber", () => {
    it.each(["17045-T5R-A00", "28442 6CA0A", "8W0857706 P JXE"])("is true for %s", (query) => {
        expect(isOnlyPartNumber(query)).toBe(true);
    });

    it.each(["17045-T5R-A00 fuel pump", "engine stalls", "2018 brakes"])("is false for %s", (query) => {
        expect(isOnlyPartNumber(query)).toBe(false);
    });
});

describe("collapseToRecalls", () => {
    it("keeps one result per recall, with its best score and components best first", () => {
        const hits = collapseToRecalls([
            { campaign: "A", component: "SEAT BELTS:FRONT", score: 0.7 },
            { campaign: "B", component: "ENGINE", score: 0.8 },
            { campaign: "A", component: "SEAT BELTS:PRETENSIONER", score: 0.9 },
        ], (score) => matchStrength(score, { possible: 0.6, strong: 0.75 }));
        expect(hits).toEqual([
            { campaign: "A", components: ["SEAT BELTS:PRETENSIONER", "SEAT BELTS:FRONT"], score: 0.9, strength: "strong", partNumbersRaw: [] },
            { campaign: "B", components: ["ENGINE"], score: 0.8, strength: "strong", partNumbersRaw: [] },
        ]);
    });

    it("drops recalls below the threshold", () => {
        const hits = collapseToRecalls([
            { campaign: "A", component: "X", score: MATCH_CUTOFFS.possible },
            { campaign: "B", component: "Y", score: MATCH_CUTOFFS.possible - 0.001 },
        ], matchStrength);
        expect(hits.map((h) => [h.campaign, h.strength])).toEqual([["A", "possible"]]);
    });

    it(`returns at most ${MATCH_MAX_RESULTS}`, () => {
        const docs = Array.from({ length: 8 }, (_, i) => ({ campaign: `C${i}`, component: "X", score: 0.9 }));
        expect(collapseToRecalls(docs, matchStrength)).toHaveLength(MATCH_MAX_RESULTS);
    });

    it("merges part numbers across components", () => {
        const [hit] = collapseToRecalls([
            { campaign: "A", component: "X", score: 1, partNumbersRaw: ["1", "2"] },
            { campaign: "A", component: "Y", score: 1, partNumbersRaw: ["2", "3"] },
        ], () => "part");
        expect(hit!.partNumbersRaw).toEqual(["1", "2", "3"]);
    });
});

describe("matchStrength", () => {
    it("labels by the cut-offs", () => {
        const cutoffs = { possible: 0.6, strong: 0.7 };
        expect(matchStrength(0.7, cutoffs)).toBe("strong");
        expect(matchStrength(0.6, cutoffs)).toBe("possible");
        expect(matchStrength(0.59, cutoffs)).toBeNull();
    });

    it("never says strong when there's no strong cut-off", () => {
        expect(matchStrength(0.99, { possible: 0.6, strong: null })).toBe("possible");
    });

    it("uses the shipped cut-offs by default", () => {
        expect(matchStrength(MATCH_CUTOFFS.possible)).not.toBeNull();
    });
});

describe("buildVehicleCatalog", () => {
    const catalog = buildVehicleCatalog(["HONDA|CIVIC|2018", "HONDA|ACCORD|2019", "HONDA|ACCORD|2018", "ACURA|MDX|2020", "bad key"]);

    it("lists makes and models by name, years newest first", () => {
        expect(catalog.makes).toEqual(["ACURA", "HONDA"]);
        expect(catalog.models("HONDA")).toEqual(["ACCORD", "CIVIC"]);
        expect(catalog.years("HONDA", "ACCORD")).toEqual([2019, 2018]);
    });

    it("answers undefined for what isn't in the data", () => {
        expect(catalog.models("TESLA")).toBeUndefined();
        expect(catalog.years("HONDA", "PILOT")).toBeUndefined();
    });

    it("knows which vehicle keys exist", () => {
        expect(catalog.has("HONDA|ACCORD|2018")).toBe(true);
        expect(catalog.has("HONDA|ACCORD|2020")).toBe(false);
        expect(catalog.has("bad key")).toBe(false);
    });
});
