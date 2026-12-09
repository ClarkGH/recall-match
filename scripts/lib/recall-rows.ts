// One line of NHTSA's FLAT_RCL file. Field layout: RCL.txt next to the zip on
// static.nhtsa.gov; summarized in docs/specs/ingest.md.
import { cleanText } from "../../shared/utils/clean-text.ts";
import { normalizeName } from "../../shared/utils/vehicle-key.ts";

export const FIELD_COUNT = 29;
export const VEHICLE_RECALL = "V";
export const SCOPE_YEARS = { from: 2015, to: 2025 } as const;

// Zero-based positions of the fields we use.
const F = {
    campaign: 1,
    make: 2,
    model: 3,
    year: 4,
    component: 6,
    manufacturer: 7,
    recallType: 10,
    receivedDate: 15,
    summary: 19,
    consequence: 20,
    remedy: 21,
    notes: 22,
    partNumbers: 26,
    doNotDrive: 27,
    parkOutside: 28,
} as const;

export type RecallRow = {
    campaign: string;
    make: string;
    model: string;
    year: number | null;
    component: string;
    manufacturer: string;
    recallType: string;
    receivedDate: string | null;
    summary: string;
    consequence: string;
    remedy: string;
    notes: string;
    // Left exactly as NHTSA wrote it: rule P7 needs its true length.
    partNumbersRaw: string;
    doNotDrive: boolean | null;
    parkOutside: boolean | null;
};

export type ParseResult
    = | { ok: true; row: RecallRow }
        | { ok: false; reason: "field-count"; fields: number };

export function parseRow(line: string): ParseResult {
    // The file ends lines with CRLF; accept them with or without the ending.
    const fields = line.replace(/\r?\n?$/, "").split("\t");
    if (fields.length !== FIELD_COUNT) return { ok: false, reason: "field-count", fields: fields.length };
    const at = (i: number) => fields[i] ?? "";

    return {
        ok: true,
        row: {
            campaign: at(F.campaign).trim(),
            make: normalizeName(at(F.make)),
            model: normalizeName(at(F.model)),
            year: parseYear(at(F.year)),
            component: normalizeName(at(F.component)),
            manufacturer: cleanText(at(F.manufacturer)),
            recallType: at(F.recallType).trim(),
            receivedDate: parseDate(at(F.receivedDate)),
            summary: cleanText(at(F.summary)),
            consequence: cleanText(at(F.consequence)),
            remedy: cleanText(at(F.remedy)),
            notes: cleanText(at(F.notes)),
            partNumbersRaw: at(F.partNumbers),
            doNotDrive: parseFlag(at(F.doNotDrive)),
            parkOutside: parseFlag(at(F.parkOutside)),
        },
    };
}

// NHTSA writes 9999 for an unknown year.
export function parseYear(text: string): number | null {
    if (!/^\d{4}$/.test(text.trim())) return null;
    const year = Number(text);
    return year === 9999 ? null : year;
}

// YYYYMMDD -> YYYY-MM-DD, or null when it isn't a real calendar date.
export function parseDate(text: string): string | null {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(text.trim());
    if (!m) return null;
    const [, y, mo, d] = m;
    const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
    if (date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) return null;
    return `${y}-${mo}-${d}`;
}

// Safety advisories: an unexpected value is unknown (null), never "No".
export function parseFlag(text: string): boolean | null {
    const value = text.trim().toLowerCase();
    if (value === "yes") return true;
    if (value === "no") return false;
    return null;
}

export function isInScope(row: RecallRow) {
    return row.recallType === VEHICLE_RECALL
        && row.year !== null
        && row.year >= SCOPE_YEARS.from
        && row.year <= SCOPE_YEARS.to;
}
