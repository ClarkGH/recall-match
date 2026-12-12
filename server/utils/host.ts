// Only answer requests addressed to this machine or the deployed host names.
// DNS rebinding lets a website point its own domain at 127.0.0.1;
// the browser then treats our API as same-origin, so a JSON-only rule no
// longer keeps it out. The Host header still carries the attacker's domain.
// No h3/Nuxt imports, so it's unit-testable.

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

// "localhost:3000" -> "localhost"; null when anything but an optional numeric port follows the name.
function hostName(header: string | undefined) {
    if (!header) return null;
    const host = header.trim().toLowerCase();
    // IPv6 hosts are bracketed ("[::1]:3000"), so the port follows "]", not the first ":".
    const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
    const port = host.slice(name.length);
    return name && (port === "" || /^:\d{1,5}$/.test(port)) ? name : null;
}

// "localhost", "127.0.0.1:3000", "[::1]:3000" -> true; anything else, or no header -> false.
export function isLocalHost(header: string | undefined) {
    const name = hostName(header);
    return name !== null && LOCAL_HOSTNAMES.has(name);
}

// A6 (docs/specs/mcp.md): localhost, or one of the deployed host names exactly.
export function isAllowedHost(header: string | undefined, publicHosts: readonly string[]) {
    const name = hostName(header);
    return name !== null && (LOCAL_HOSTNAMES.has(name) || publicHosts.includes(name));
}

// NUXT_PUBLIC_HOSTS: "a.example,b.example" -> ["a.example", "b.example"].
export const parsePublicHosts = (config: string) => config.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
