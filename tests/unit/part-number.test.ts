import { describe, expect, it } from "vitest";
import { NHTSA_PART_FIELD_LIMIT, queryPartKeys, storedPartKeys } from "../../shared/utils/part-number.ts";

describe("storedPartKeys", () => {
    it("P1 drops text in parentheses", () => {
        expect(storedPartKeys("88810AA500 (Elantra)")).toEqual(["88810AA500"]);
    });

    it("P1 drops an unclosed parenthesis to the end", () => {
        expect(storedPartKeys("88810AA500, 88810AA510 (Elan")).toEqual(["88810AA500", "88810AA510"]);
    });

    it("P2 splits on commas, semicolons, slashes and the word and", () => {
        expect(storedPartKeys("81230-1W010 and 81230-1W030")).toEqual(["812301W010", "812301W030"]);
        expect(storedPartKeys("17045-T5R-A00, 17045-T6N-A01; 17045-TBA-A00/17045-TVA-A00")).toEqual([
            "17045T5RA00", "17045T6NA01", "17045TBAA00", "17045TVAA00",
        ]);
        expect(storedPartKeys("12345-AB AND 67890-CD")).toEqual(["12345AB", "67890CD"]);
    });

    it("P2 splits on & with spaces around it", () => {
        expect(storedPartKeys("1112159 & 1112222")).toEqual(["1112159", "1112222"]);
        expect(storedPartKeys("ML3Z-13A613-A, W712852-S300 & W723258-S900")).toEqual([
            "ML3Z13A613A", "W712852S300", "W723258S900",
        ]);
    });

    it("P2 does not split inside a word containing and", () => {
        expect(storedPartKeys("BRAND12345")).toEqual(["BRAND12345"]);
    });

    it("P2 does not split on & inside a brand name", () => {
        expect(storedPartKeys("K&N 81-0300")).toEqual(["KN810300", "810300"]);
    });

    it("P3 keeps what follows the last colon", () => {
        expect(storedPartKeys("VW:Part-No.: 5Q0.614.517.DS")).toEqual(["5Q0614517DS"]);
    });

    it("P4 removes long all-letter words", () => {
        expect(storedPartKeys("NX61-2D251-BNA Left Rear Caliper")).toEqual(["NX612D251BNA"]);
        expect(storedPartKeys("Braun part number 509541")).toEqual(["509541"]);
    });

    it("P4 keeps hyphenated pieces and short letter groups", () => {
        expect(storedPartKeys("KDNR-66S01")).toEqual(["KDNR66S01"]);
        expect(storedPartKeys("8W0857706 P JXE")).toEqual(["8W0857706PJXE", "8W0857706"]);
    });

    it("P5 uppercases and removes everything but letters and digits", () => {
        expect(storedPartKeys("5Q1 905 865")).toEqual(["5Q1905865"]);
        expect(storedPartKeys("17045-t5r-a00")).toEqual(["17045T5RA00"]);
    });

    it("P5b also stores each piece that has a digit", () => {
        expect(storedPartKeys("700-000434 P")).toEqual(["700000434P", "700000434"]);
        expect(storedPartKeys("SU82200001 – SU83900100")).toEqual([
            "SU82200001SU83900100", "SU82200001", "SU83900100",
        ]);
    });

    it("P6 drops keys that are too short, too long or have no digit", () => {
        expect(storedPartKeys("N/A")).toEqual([]);
        expect(storedPartKeys("The old software part numbers are:")).toEqual([]);
        expect(storedPartKeys("1234")).toEqual([]);
        expect(storedPartKeys("ABCDEFG")).toEqual([]);
        expect(storedPartKeys("1".repeat(31))).toEqual([]);
        expect(storedPartKeys("1".repeat(30))).toEqual(["1".repeat(30)]);
    });

    it("P7 drops the last number of a field NHTSA cut off at 100 characters", () => {
        const tail = "1234567-A00,1234567-A01,1234567-A0";
        const raw = `(${"x".repeat(NHTSA_PART_FIELD_LIMIT - tail.length - 3)}) ${tail}`;
        expect(raw).toHaveLength(NHTSA_PART_FIELD_LIMIT);
        expect(storedPartKeys(raw)).toEqual(["1234567A00", "1234567A01"]);
    });

    it("P7 keeps the last number of a shorter field", () => {
        expect(storedPartKeys("1234567-A00,1234567-A01")).toEqual(["1234567A00", "1234567A01"]);
    });

    it("P8 removes wildcards and keeps the rest exact", () => {
        expect(storedPartKeys("LX6B-6B629-E*")).toEqual(["LX6B6B629E"]);
    });

    it("returns each key once", () => {
        expect(storedPartKeys("88810-AA500, 88810AA500")).toEqual(["88810AA500"]);
    });

    it("returns nothing for blank input", () => {
        expect(storedPartKeys("")).toEqual([]);
        expect(storedPartKeys("   ")).toEqual([]);
    });
});

describe("queryPartKeys", () => {
    it("matches the stored key however the user types it", () => {
        expect(queryPartKeys("88810-aa500")).toEqual(storedPartKeys("88810AA500"));
        expect(queryPartKeys("28442 6CA0A")).toEqual(["284426CA0A"]);
    });

    it("finds each number when the user types two joined by &", () => {
        expect(queryPartKeys("1112159 & 1112222")).toEqual(["1112159", "1112222"]);
    });

    it("does not add per-piece keys", () => {
        expect(queryPartKeys("700-000434 P")).toEqual(["700000434P"]);
    });

    it("never treats user input as truncated", () => {
        const text = `${"1234567-A00,".repeat(7)}1234567-A99`.padEnd(NHTSA_PART_FIELD_LIMIT, " ");
        expect(text).toHaveLength(NHTSA_PART_FIELD_LIMIT);
        expect(queryPartKeys(text)).toContain("1234567A99");
    });
});
