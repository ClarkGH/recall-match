import { describe, expect, it } from "vitest";
import { createGrouper } from "../../scripts/lib/group.ts";
import { parseRow, type RecallRow } from "../../scripts/lib/recall-rows.ts";
import { recallLine } from "../fixtures/recall-line.ts";

function row(overrides: Parameters<typeof recallLine>[0] = {}): RecallRow {
    const result = parseRow(recallLine(overrides));
    if (!result.ok) throw new Error("fixture line failed to parse");
    return result.row;
}

function group(rows: RecallRow[]) {
    const grouper = createGrouper();
    rows.forEach((r) => grouper.add(r));
    return grouper.result();
}

describe("createGrouper", () => {
    it("puts every vehicle of one campaign component in one search unit", () => {
        const { matches, campaigns } = group([
            row(),
            row({ model: "CIVIC", partNumbers: "17045-TBA-A00" }),
            row({ year: "2019" }),
        ]);
        expect(campaigns.size).toBe(1);
        expect(matches.size).toBe(1);
        expect([...matches.get("20V314000:FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP")!.vehicleKeys]).toEqual([
            "HONDA|ACCORD|2018",
            "HONDA|CIVIC|2018",
            "HONDA|ACCORD|2019",
        ]);
    });

    it("collects part numbers once per search unit, whichever vehicle row they came on", () => {
        const [match] = group([
            row(),
            row({ partNumbers: "17045-T6N-A01" }),
            row({ model: "CIVIC" }),
        ]).matches.values();
        expect(match!.vehicleKeys.size).toBe(2);
        expect(match!.partNumbersRaw).toEqual(new Set(["17045-T5R-A00", "17045-T6N-A01"]));
        expect(match!.partKeys).toEqual(new Set(["17045T5RA00", "17045T6NA01"]));
    });

    it("merges part keys from differently written fields", () => {
        const [match] = group([row({ partNumbers: "88810-AA500" }), row({ year: "2019", partNumbers: "88810AA500 (Elantra)" })]).matches.values();
        expect(match!.partNumbersRaw.size).toBe(2);
        expect(match!.partKeys).toEqual(new Set(["88810AA500"]));
    });

    it("records nothing for a blank part-number field", () => {
        const [match] = group([row({ partNumbers: "  " })]).matches.values();
        expect(match!.vehicleKeys.size).toBe(1);
        expect(match!.partNumbersRaw.size).toBe(0);
        expect(match!.partKeys.size).toBe(0);
    });

    it("makes one search unit per component in a campaign", () => {
        const { matches, campaigns } = group([row(), row({ component: "ENGINE" })]);
        expect(campaigns.size).toBe(1);
        expect([...matches.keys()]).toEqual(["20V314000:FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP", "20V314000:ENGINE"]);
    });

    it("merges component names that differ only in spacing", () => {
        expect(group([row({ component: "ENGINE" }), row({ component: " ENGINE  " })]).matches.size).toBe(1);
    });

    it("keeps the first row's campaign fields and counts disagreements", () => {
        const { campaigns, campaignConflicts } = group([row(), row({ remedy: "Something else" }), row()]);
        expect(campaigns.get("20V314000")!.remedy).toMatch(/^Honda will notify owners/);
        expect(campaignConflicts).toBe(1);
    });

    it("refuses a row without a year", () => {
        expect(() => group([row({ year: "9999" })])).toThrow(/isInScope/);
    });
});
