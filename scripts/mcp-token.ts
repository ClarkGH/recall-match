// pnpm mcp:token <name> — makes an MCP access token (docs/runbook.md#mcp-tokens).
import { randomBytes } from "node:crypto";
import { hashToken } from "../server/utils/mcp-access.ts";

const name = process.argv[2];
if (!name || !/^[\w.-]{1,40}$/.test(name)) {
    console.error("Usage: pnpm mcp:token <name>  (letters, numbers, dot, dash, underscore; up to 40)");
    process.exit(1);
}

const token = randomBytes(32).toString("base64url");
console.log(`Token for ${name} (shown once; give it to them, don't store it):\n\n  ${token}\n`);
console.log(`Add to NUXT_MCP_TOKENS (comma-separated):\n\n  ${name}:${hashToken(token)}`);
