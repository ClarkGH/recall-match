// Rules P1–P8 in docs/specs/ingest.md#part-numbers. Ingest and search must both
// use this file, or "88810-aa500" never finds a stored "88810AA500".

export const NHTSA_PART_FIELD_LIMIT = 100;

const KEY_LENGTH = { min: 5, max: 30 } as const;

// P1: an unclosed "(" runs to the end; truncated fields leave those behind.
const PARENS = /\([^)]*\)?/g;
// P2: "&" only with spaces around it, so brand names like "K&N 81-0300" stay whole.
const SEPARATORS = /[,;/]|\band\b|\s&\s/i;
// P4
const LONG_WORD = /^[A-Za-z]{4,}$/;

function splitPieces(text: string) {
    return text.replace(PARENS, " ").split(SEPARATORS);
}

function tokensOf(piece: string) {
    const afterLabel = piece.slice(piece.lastIndexOf(":") + 1); // P3
    return afterLabel.split(/\s+/).filter((t) => t && !LONG_WORD.test(t));
}

// P5 (P8 falls out of it: "*" is not a letter or digit).
function compact(text: string) {
    return text.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// P6
function isKey(key: string) {
    return key.length >= KEY_LENGTH.min && key.length <= KEY_LENGTH.max && /\d/.test(key);
}

function keysOf(pieces: string[], { splitTokens }: { splitTokens: boolean }) {
    const keys = new Set<string>();
    for (const piece of pieces) {
        const tokens = tokensOf(piece);
        const whole = compact(tokens.join(""));
        if (isKey(whole)) keys.add(whole);
        if (splitTokens && tokens.length > 1) { // P5b
            for (const token of tokens) {
                const key = compact(token);
                if (isKey(key)) keys.add(key);
            }
        }
    }
    return [...keys];
}

export function storedPartKeys(raw: string): string[] {
    const pieces = splitPieces(raw);
    if (raw.length === NHTSA_PART_FIELD_LIMIT) pieces.pop(); // P7
    return keysOf(pieces, { splitTokens: true });
}

// No P5b: the user typed one number, and its full key is what was stored.
export function queryPartKeys(text: string): string[] {
    return keysOf(splitPieces(text), { splitTokens: false });
}
