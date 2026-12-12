// /mcp: Streamable HTTP MCP endpoint (docs/specs/mcp.md). Logic in server/utils/mcp.ts.
import { createTokenLimiter, parseTokenConfig, type TokenEntry } from "../utils/mcp-access.ts";
import { handleMcpRequest } from "../utils/mcp.ts";

// Per-token counts must outlive a request (A3).
const limiter = createTokenLimiter();
let parsed: { config: string; tokens: TokenEntry[] } | undefined;

export default defineEventHandler(async (event) => {
    const config = useRuntimeConfig(event);
    if (parsed?.config !== config.mcpTokens) parsed = { config: config.mcpTokens, tokens: parseTokenConfig(config.mcpTokens) };

    const response = await handleMcpRequest(toWebRequest(event), {
        getDb,
        openai: getOpenAI(),
        tokens: parsed.tokens,
        limiter,
        wordsBudgetPerDay: Number(config.wordsBudgetPerDay),
        allowedOrigins: [],
    });
    return sendWebResponse(event, response);
});
