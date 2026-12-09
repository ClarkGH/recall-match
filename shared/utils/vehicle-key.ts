// Ingest and search must build keys the same way, or a stored "HONDA|ACCORD|2018"
// never matches what the user picked.

export type Vehicle = { make: string; model: string; year: number };

// The NHTSA file has stray and doubled spaces in some names ("MODEL 3 ").
export function normalizeName(name: string) {
    return name.trim().replace(/\s+/g, " ").toUpperCase();
}

export function vehicleKey({ make, model, year }: Vehicle) {
    return `${normalizeName(make)}|${normalizeName(model)}|${year}`;
}
