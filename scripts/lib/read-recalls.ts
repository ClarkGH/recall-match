import { createGrouper, type GroupResult } from "./group.ts";
import { isInScope, parseRow } from "./recall-rows.ts";

export type ReadResult = GroupResult & { rows: number; badRows: number; inScope: number };

export async function readRecalls(lines: AsyncIterable<string>): Promise<ReadResult> {
    const grouper = createGrouper();
    let rows = 0;
    let badRows = 0;
    let inScope = 0;
    for await (const line of lines) {
        if (!line) continue;
        rows++;
        const parsed = parseRow(line);
        if (!parsed.ok) {
            badRows++;
            continue;
        }
        if (!isInScope(parsed.row)) continue;
        inScope++;
        grouper.add(parsed.row);
    }
    return { ...grouper.result(), rows, badRows, inScope };
}
