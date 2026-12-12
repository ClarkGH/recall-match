// The make → model → year lists for the picker (docs/specs/match.md, O1). No h3 or
// auto-imports, so it's testable in plain Node.
import type { Db } from "mongodb";
import { recallCollections } from "../../shared/utils/recall-db.ts";

export type VehicleCatalog = {
    makes: string[];
    models: (make: string) => string[] | undefined;
    years: (make: string, model: string) => number[] | undefined;
    has: (key: string) => boolean;
};

export function buildVehicleCatalog(vehicleKeys: Iterable<string>): VehicleCatalog {
    const tree = new Map<string, Map<string, Set<number>>>();
    const keys = new Set<string>();
    for (const key of vehicleKeys) {
        const [make, model, yearText] = key.split("|");
        const year = Number(yearText);
        if (!make || !model || !Number.isInteger(year)) continue;
        keys.add(key);
        let models = tree.get(make);
        if (!models) tree.set(make, (models = new Map()));
        let years = models.get(model);
        if (!years) models.set(model, (years = new Set()));
        years.add(year);
    }

    const byName = (a: string, b: string) => a.localeCompare(b);
    return {
        makes: [...tree.keys()].sort(byName),
        models: (make) => {
            const models = tree.get(make);
            return models && [...models.keys()].sort(byName);
        },
        years: (make, model) => {
            const years = tree.get(make)?.get(model);
            return years && [...years].sort((a, b) => b - a);
        },
        has: (key) => keys.has(key),
    };
}

// Rebuilt when a new load completes (its runId changes); otherwise built once.
let cached: { runId: string; catalog: VehicleCatalog } | undefined;

export async function getVehicleCatalog(db: Db, runId: string): Promise<VehicleCatalog> {
    if (cached?.runId !== runId) {
        const keys = (await recallCollections(db).matches.distinct("vehicleKeys")) as string[];
        cached = { runId, catalog: buildVehicleCatalog(keys) };
    }
    return cached.catalog;
}
