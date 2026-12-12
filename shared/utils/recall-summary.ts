// O1: "X is recalling certain [vehicles]." Measured on the 2026-12-10 file: the
// sentence ends at a period followed by a capital, but not at "Inc." or "Co.".
// Used for the embedded text and for the summary the page shows.
const OPENING = /^.{0,200}?\b[Ii]s recalling\b.*?(?<!\b(?:Inc|Co|Corp|Ltd|No))\.(?=\s+["(A-Z0-9]|\s*$)/;

// A summary that is one long sentence holds the defect too; keep it whole.
export function stripOpening(summary: string) {
    const match = OPENING.exec(summary);
    if (!match) return summary;
    return summary.slice(match[0].length).trim() || summary;
}
