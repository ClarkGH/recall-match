// Builds FLAT_RCL lines for tests. The base is a real row (20V314000, 2018 Accord fuel pump), trimmed.
const BASE: string[] = [
    "180531", "20V314000", "HONDA", "ACCORD", "2018", "20V-314", "FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP",
    "Honda (American Honda Motor Co.)", "20170801", "20190131", "V", "136057", "20200722", "MFR",
    "HONDA", "20200528", "20200603", "573", "",
    "Honda (American Honda Motor Co.) is recalling certain 2018-2019 Honda Accord vehicles. The low-pressure fuel pump inside the fuel tank may fail.",
    "If the fuel pump fails, the engine can stall while driving, increasing the risk of a crash.",
    "Honda will notify owners and dealers will replace the fuel pump assembly, free of charge.",
    "Owners may also contact the NHTSA Vehicle Safety Hotline.",
    "000047380000101797000000221", "Fuel Pump Module", "Accord", "17045-T5R-A00", "No", "No",
];

const INDEX = {
    campaign: 1, make: 2, model: 3, year: 4, component: 6, manufacturer: 7, recallType: 10,
    receivedDate: 15, summary: 19, consequence: 20, remedy: 21, notes: 22, partNumbers: 26, doNotDrive: 27, parkOutside: 28,
} as const;

export function recallLine(overrides: Partial<Record<keyof typeof INDEX, string>> = {}) {
    const fields = [...BASE];
    for (const [name, value] of Object.entries(overrides)) {
        fields[INDEX[name as keyof typeof INDEX]] = value;
    }
    return fields.join("\t");
}
