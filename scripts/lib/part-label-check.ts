import { queryPartKeys } from "../../shared/utils/part-number.ts";
import { vehicleKey, type Vehicle } from "../../shared/utils/vehicle-key.ts";
import type { MatchGroup } from "./group.ts";

export type GoldenQuery = {
    kind: "part" | "problem" | "none";
    vehicle: Vehicle;
    query: string;
    relevant: Record<string, number>;
};

export type LabelCheck = { query: string; vehicle: string; expected: string[]; found: string[]; ok: boolean };

// Exact lookup, the same one slice 2 will run: the user's vehicle plus any shared key.
export function findPartCampaigns(matches: Iterable<MatchGroup>, vehicle: Vehicle, query: string) {
    const vKey = vehicleKey(vehicle);
    const keys = queryPartKeys(query);
    const campaigns = new Set<string>();
    for (const m of matches) {
        if (m.vehicleKeys.has(vKey) && keys.some((k) => m.partKeys.has(k))) campaigns.add(m.campaign);
    }
    return [...campaigns].sort();
}

// Checks "part" labels, and "none" entries that look like part numbers.
export function checkPartLabels(queries: GoldenQuery[], matches: MatchGroup[]): LabelCheck[] {
    return queries
        .filter((q) => q.kind === "part" || (q.kind === "none" && queryPartKeys(q.query).length > 0))
        .map((q) => {
            const expected = Object.keys(q.relevant).sort();
            const found = findPartCampaigns(matches, q.vehicle, q.query);
            return {
                query: q.query,
                vehicle: vehicleKey(q.vehicle),
                expected,
                found,
                ok: expected.length === found.length && expected.every((c, i) => c === found[i]),
            };
        });
}
