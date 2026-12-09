import { describe, expect, it } from "vitest";
import { cleanText } from "../../shared/utils/clean-text.ts";

describe("cleanText", () => {
    it.each([
        ["collapses whitespace runs", "fuel  pump\n\tfailure ", "fuel pump failure"],
        ["turns control characters into spaces", "fuel\u0007pump", "fuel pump"],
        ["turns zero-width spaces into spaces", "fuel\u200Bpump", "fuel pump"],
        ["drops direction overrides", "Ac\u202Ecord", "Accord"],
        ["drops variation selectors", "Cor\uFE0Folla", "Corolla"],
        ["keeps real non-ASCII text", "driver’s view – rear", "driver’s view – rear"],
        ["returns empty for blank input", " \n\t ", ""],
    ])("%s", (_name, input, expected) => {
        expect(cleanText(input)).toBe(expected);
    });
});
