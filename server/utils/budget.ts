// A4: plain-words searches per UTC day, shared by the page and MCP (docs/specs/mcp.md).
// Counted in Mongo so a restart or a second instance can't reset it.
import type { Db } from "mongodb";

export const USAGE_COLLECTION = "usage";

export class BudgetSpentError extends Error {}

type UsageDoc = { _id: string; count: number };

export const usageDay = (now: Date) => now.toISOString().slice(0, 10);

// Counts first, then checks: refused calls still count, which only makes the cap stricter.
export async function takeWordsBudget(db: Db, perDay: number, now = new Date()) {
    const doc = await db.collection<UsageDoc>(USAGE_COLLECTION).findOneAndUpdate(
        { _id: `words:${usageDay(now)}` },
        { $inc: { count: 1 } },
        { upsert: true, returnDocument: "after" },
    );
    if (!doc || doc.count > perDay) {
        throw new BudgetSpentError("Plain-words search is paused until midnight UTC: today's budget is used up. Part-number searches still work.");
    }
}
