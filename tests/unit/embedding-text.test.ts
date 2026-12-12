import { describe, expect, it } from "vitest";
import { embeddingText, textHash } from "../../scripts/lib/embedding-text.ts";
import { stripOpening } from "../../shared/utils/recall-summary.ts";

describe("stripOpening", () => {
    it("removes the opening recalling sentence", () => {
        expect(stripOpening(
            "Honda (American Honda Motor Co.) is recalling certain 2018-2019 Honda Accord vehicles. The low-pressure fuel pump inside the fuel tank may fail.",
        )).toBe("The low-pressure fuel pump inside the fuel tank may fail.");
    });

    it("handles other wordings of the opening", () => {
        expect(stripOpening("Vanguard National Trailer Corporation (Vanguard) is recalling two 2022 VIP 53 ft. trailers.  The wheel hubs may lack grease."))
            .toBe("The wheel hubs may lack grease.");
    });

    it("does not end the sentence at Inc. or Co.", () => {
        expect(stripOpening("Alamo Group Inc. (Alamo) is recalling certain 2019-2021 Old Dominion Brush Co. LCT450 vehicles. The hose may leak."))
            .toBe("The hose may leak.");
    });

    it("does not end the sentence at a period before a lowercase word", () => {
        expect(stripOpening("Chicago Scooter Company is recalling certain model year 2016-2017 go. scooters made in 2015.  The bearings may fail."))
            .toBe("The bearings may fail.");
    });

    it("keeps a one-sentence summary whole", () => {
        const summary = "Mercedes-Benz USA, LLC (MBUSA) is recalling certain 2014 C250 vehicles with air bag inflators that may explode.";
        expect(stripOpening(summary)).toBe(summary);
    });

    it("leaves a summary without the opening alone", () => {
        const summary = "American Manufacturing Operations, Inc. (AMO) 2025 AMO Utility trailers. The shackle nuts may loosen.";
        expect(stripOpening(summary)).toBe(summary);
    });

    it("only looks for the opening near the start", () => {
        const summary = `${"The pump may fail. ".repeat(12)}Honda is recalling certain vehicles. More text.`;
        expect(stripOpening(summary)).toBe(summary);
    });
});

describe("embeddingText", () => {
    it("joins component, defect and consequence", () => {
        expect(embeddingText({
            component: "FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP",
            summary: "Honda is recalling certain 2018 Accord vehicles. The pump may fail.",
            consequence: "The engine can stall.",
        })).toBe("FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP. The pump may fail. The engine can stall.");
    });

    it("tolerates an empty consequence", () => {
        expect(embeddingText({ component: "ENGINE", summary: "The pump may fail.", consequence: "" })).toBe("ENGINE. The pump may fail.");
    });
});

describe("textHash", () => {
    it("is stable and differs by text", () => {
        expect(textHash("a")).toBe(textHash("a"));
        expect(textHash("a")).not.toBe(textHash("b"));
        expect(textHash("a")).toMatch(/^[0-9a-f]{64}$/);
    });
});
