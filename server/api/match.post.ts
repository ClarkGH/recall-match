// POST /api/match { make, model, year, query } -> MatchResponse (docs/specs/match.md).
// The logic lives in server/utils/match.ts; this file maps it onto HTTP.
import type { MatchResponse } from "../../shared/types/match.ts";

export default defineEventHandler(async (event): Promise<MatchResponse> => {
    if (!isJsonContentType(getRequestHeader(event, "content-type"))) {
        throw createError({ statusCode: 415, statusMessage: "Content-Type must be application/json" });
    }

    let input: MatchRequest;
    try {
        input = parseMatchBody(await readBody(event));
    } catch (err) {
        if (err instanceof MatchInputError) throw createError({ statusCode: 400, statusMessage: err.message });
        throw err;
    }

    try {
        const db = await getDb();
        const { wordsBudgetPerDay } = useRuntimeConfig(event);
        return await matchRecalls(db, getOpenAI(), input, () => takeWordsBudget(db, Number(wordsBudgetPerDay)));
    } catch (err) {
        if (err instanceof BudgetSpentError) throw createError({ statusCode: 429, statusMessage: err.message });
        if (err instanceof MatchInputError) throw createError({ statusCode: 400, statusMessage: err.message });
        if (err instanceof DataNotReadyError) throw createError({ statusCode: 503, statusMessage: err.message });
        // R4: details stay in the server log, and never the query.
        console.error("match failed:", err instanceof Error ? err.message : err);
        throw createError({ statusCode: 502, statusMessage: "Matching is unavailable right now" });
    }
});
