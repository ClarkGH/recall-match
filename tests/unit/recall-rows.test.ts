import { describe, expect, it } from "vitest";
import { isInScope, parseDate, parseFlag, parseRow, parseYear, type RecallRow } from "../../scripts/lib/recall-rows.ts";
import { normalizeName, vehicleKey } from "../../shared/utils/vehicle-key.ts";
import { recallLine } from "../fixtures/recall-line.ts";

function row(overrides: Parameters<typeof recallLine>[0] = {}): RecallRow {
    const result = parseRow(recallLine(overrides));
    if (!result.ok) throw new Error("fixture line failed to parse");
    return result.row;
}

describe("parseRow", () => {
    it("reads a real row", () => {
        expect(row()).toMatchObject({
            campaign: "20V314000",
            make: "HONDA",
            model: "ACCORD",
            year: 2018,
            component: "FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP",
            recallType: "V",
            receivedDate: "2020-05-28",
            partNumbersRaw: "17045-T5R-A00",
            doNotDrive: false,
            parkOutside: false,
        });
    });

    it.each([["CRLF", "\r\n"], ["LF", "\n"], ["a lone CR", "\r"]])("strips a %s line ending", (_name, ending) => {
        const result = parseRow(recallLine({ parkOutside: "Yes" }) + ending);
        expect(result.ok && result.row.parkOutside).toBe(true);
    });

    it.each([
        ["too few fields", recallLine().split("\t").slice(0, 28).join("\t"), 28],
        ["a stray tab inside a field", recallLine({ summary: "fuel\tpump" }), 30],
        ["an empty line", "", 1],
    ])("rejects %s", (_name, line, fields) => {
        expect(parseRow(line)).toEqual({ ok: false, reason: "field-count", fields });
    });

    it("normalizes spacing and case in names so they group together", () => {
        const r = row({ make: " honda ", model: "MODEL  3 ", component: "FUEL PUMP " });
        expect([r.make, r.model, r.component]).toEqual(["HONDA", "MODEL 3", "FUEL PUMP"]);
    });

    it("cleans display text", () => {
        expect(row({ summary: "  pump\u0007 may\u200Bfail  " }).summary).toBe("pump may fail");
    });

    it("leaves part numbers exactly as written", () => {
        const raw = " 88810AA500 (Elantra),  88810K2500 ";
        expect(row({ partNumbers: raw }).partNumbersRaw).toBe(raw);
    });
});

describe("parseYear", () => {
    it.each([
        ["2018", 2018],
        [" 2018 ", 2018],
        ["9999", null],
        ["", null],
        ["18", null],
        ["20l8", null],
    ])("%j -> %j", (text, expected) => {
        expect(parseYear(text)).toBe(expected);
    });
});

describe("parseDate", () => {
    it.each([
        ["20200528", "2020-05-28"],
        ["20240229", "2024-02-29"],
        ["20230229", null],
        ["20201301", null],
        ["20200500", null],
        ["2020-05-28", null],
        ["", null],
    ])("%j -> %j", (text, expected) => {
        expect(parseDate(text)).toBe(expected);
    });
});

describe("parseFlag", () => {
    it.each([
        ["Yes", true],
        ["No", false],
        [" yes ", true],
        ["", null],
        ["Y", null],
        ["Unknown", null],
    ])("%j -> %j", (text, expected) => {
        expect(parseFlag(text)).toBe(expected);
    });
});

describe("isInScope", () => {
    it.each([
        ["a 2018 vehicle recall", {}, true],
        ["the first year in scope", { year: "2015" }, true],
        ["the last year in scope", { year: "2025" }, true],
        ["a year before scope", { year: "2014" }, false],
        ["a year after scope", { year: "2026" }, false],
        ["an unknown year", { year: "9999" }, false],
        ["a tire recall", { recallType: "T" }, false],
        ["an equipment recall", { recallType: "E" }, false],
    ])("%s -> %s", (_name, overrides, expected) => {
        expect(isInScope(row(overrides))).toBe(expected);
    });
});

describe("vehicleKey", () => {
    it("builds the same key however the name is spaced or cased", () => {
        expect(vehicleKey({ make: "tesla", model: " Model  3 ", year: 2020 })).toBe("TESLA|MODEL 3|2020");
        expect(vehicleKey({ make: "TESLA", model: "MODEL 3", year: 2020 })).toBe("TESLA|MODEL 3|2020");
    });

    it("normalizes tabs and newlines like spaces", () => {
        expect(normalizeName("CR-V\t HYBRID\n")).toBe("CR-V HYBRID");
    });
});
