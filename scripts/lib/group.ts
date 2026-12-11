// Rows stream in one at a time; this folds them into campaigns and search
// units (campaign x component name) without holding the file in memory.
import { storedPartKeys } from "../../shared/utils/part-number.ts";
import { vehicleKey } from "../../shared/utils/vehicle-key.ts";
import type { RecallRow } from "./recall-rows.ts";

export type CampaignFields = Pick<
    RecallRow,
    "campaign" | "manufacturer" | "receivedDate" | "summary" | "consequence" | "remedy" | "notes" | "doNotDrive" | "parkOutside"
>;

export type MatchGroup = {
    id: string;
    campaign: string;
    component: string;
    vehicleKeys: Set<string>;
    // Campaign-wide: NHTSA gives every vehicle in a recall the same part list, so
    // a part number can't show which vehicle it fits (docs/specs/ingest.md).
    partNumbersRaw: Set<string>;
    partKeys: Set<string>;
};

export type GroupResult = {
    campaigns: Map<string, CampaignFields>;
    matches: Map<string, MatchGroup>;
    // Rows whose campaign-level fields disagreed with the first row seen (first wins).
    campaignConflicts: number;
};

const CAMPAIGN_KEYS = [
    "manufacturer", "receivedDate", "summary", "consequence", "remedy", "notes", "doNotDrive", "parkOutside",
] as const;

export function matchId(campaign: string, component: string) {
    return `${campaign}:${component}`;
}

export function createGrouper() {
    const campaigns = new Map<string, CampaignFields>();
    const matches = new Map<string, MatchGroup>();
    let campaignConflicts = 0;

    function add(row: RecallRow) {
        if (row.year === null) throw new Error(`Row for ${row.campaign} has no year; filter with isInScope first`);

        const known = campaigns.get(row.campaign);
        if (!known) {
            campaigns.set(row.campaign, {
                campaign: row.campaign,
                manufacturer: row.manufacturer,
                receivedDate: row.receivedDate,
                summary: row.summary,
                consequence: row.consequence,
                remedy: row.remedy,
                notes: row.notes,
                doNotDrive: row.doNotDrive,
                parkOutside: row.parkOutside,
            });
        } else if (CAMPAIGN_KEYS.some((k) => known[k] !== row[k])) {
            campaignConflicts++;
        }

        const id = matchId(row.campaign, row.component);
        let match = matches.get(id);
        if (!match) {
            match = {
                id, campaign: row.campaign, component: row.component,
                vehicleKeys: new Set(), partNumbersRaw: new Set(), partKeys: new Set(),
            };
            matches.set(id, match);
        }
        match.vehicleKeys.add(vehicleKey({ make: row.make, model: row.model, year: row.year }));
        if (row.partNumbersRaw.trim() && !match.partNumbersRaw.has(row.partNumbersRaw)) {
            match.partNumbersRaw.add(row.partNumbersRaw);
            for (const key of storedPartKeys(row.partNumbersRaw)) match.partKeys.add(key);
        }
    }

    function result(): GroupResult {
        return { campaigns, matches, campaignConflicts };
    }

    return { add, result };
}
