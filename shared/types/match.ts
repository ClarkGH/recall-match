import type { MatchStrength } from "../utils/match-strength.ts";

// One recall in the response: components of a campaign are collapsed (M5).
// No score, embedding or internal ids: the client never needs them.
export type RecallResult = {
    campaign: string;
    components: string[];
    strength: MatchStrength;
    manufacturer: string;
    summary: string;
    consequence: string;
    remedy: string;
    receivedDate: string | null;
    doNotDrive: boolean | null;
    parkOutside: boolean | null;
    partNumbersRaw?: string[];
};

export type MatchResponse = {
    dataAsOf: string;
    via: "part" | "words" | "none";
    results: RecallResult[];
};

export type VehiclesResponse = { makes: string[] } | { models: string[] } | { years: number[] };
