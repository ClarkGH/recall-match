// GET /api/vehicles -> { makes }; ?make= -> { models }; ?make=&model= -> { years }.
// Values are only looked up in an in-memory catalog, never put in a Mongo query.
import type { VehiclesResponse } from "../../shared/types/match.ts";
import { readIngestMeta, recallCollections } from "../../shared/utils/recall-db.ts";

export default defineEventHandler(async (event): Promise<VehiclesResponse> => {
    const { make, model } = getQuery(event);
    if ((make !== undefined && typeof make !== "string") || (model !== undefined && typeof model !== "string")) {
        throw createError({ statusCode: 400, statusMessage: "make and model must each be given once" });
    }

    let catalog;
    try {
        const db = await getDb();
        const meta = await readIngestMeta(recallCollections(db));
        if (meta?.status !== "complete") throw createError({ statusCode: 503, statusMessage: "Recall data is loading" });
        catalog = await getVehicleCatalog(db, meta.runId);
    } catch (err) {
        if (isError(err)) throw err;
        console.error("vehicles failed:", err instanceof Error ? err.message : err);
        throw createError({ statusCode: 502, statusMessage: "Vehicle list is unavailable right now" });
    }

    if (make === undefined) return { makes: catalog.makes };
    if (model === undefined) {
        const models = catalog.models(make);
        if (!models) throw createError({ statusCode: 404, statusMessage: "Unknown make" });
        return { models };
    }
    const years = catalog.years(make, model);
    if (!years) throw createError({ statusCode: 404, statusMessage: "Unknown make and model" });
    return { years };
});
