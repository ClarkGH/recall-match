// Refuse requests not addressed to localhost or a deployed host name (DNS rebinding).
// The check lives in server/utils/host.ts.
export default defineEventHandler((event) => {
    const host = getRequestHeader(event, "host");
    // Nitro's own requests (prerender, server-side $fetch) carry no Host header.
    // A rebinding attack always does: browsers send Host on every request and
    // pages can't remove it (it's a forbidden header).
    if (host === undefined) return;
    if (!isAllowedHost(host, parsePublicHosts(useRuntimeConfig(event).publicHosts))) {
        throw createError({ statusCode: 403, statusMessage: "Unknown host" });
    }
});
