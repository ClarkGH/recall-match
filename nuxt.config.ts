export default defineNuxtConfig({

    modules: ["@nuxt/eslint", "@nuxt/ui"],

    devtools: { enabled: true },

    app: {
        head: {
            htmlAttrs: { lang: "en" },
            title: "Recall match",
            meta: [
                {
                    name: "description",
                    content: "Enter your car and a part number or a problem, and see the NHTSA safety recalls that match.",
                },
            ],
        },
    },

    css: ["~/assets/css/main.css"],

    // Empty defaults, filled at runtime from NUXT_MONGODB_URI / NUXT_OPENAI_KEY.
    runtimeConfig: {
        mongodbUri: "",
        openaiKey: "",
        // A4 (docs/specs/mcp.md): NUXT_WORDS_BUDGET_PER_DAY.
        wordsBudgetPerDay: 300,
        // A2: "name:sha256hex,…", from `pnpm mcp:token`. Empty means no token works.
        mcpTokens: "",
        // A6: NUXT_PUBLIC_HOSTS, the deployed host names, comma-separated. Empty: localhost only.
        publicHosts: "",
        public: {},
    },

    // D7: the viewer is built from committed run files, not the database.
    routeRules: {
        "/evals": { prerender: true },
        "/api/evals": { prerender: true },
    },
    compatibilityDate: "2026-12-08",

    nitro: {
        compressPublicAssets: true,
        // Relative to server/. Bundles eval/ into the build, read with useStorage("assets:evals").
        serverAssets: [{ baseName: "evals", dir: "../eval" }],
    },

    // ESLint also formats (no Prettier): `pnpm lint:fix` applies this style.
    eslint: {
        config: {
            stylistic: {
                indent: 4,
                quotes: "double",
                semi: true,
                braceStyle: "1tbs",
                arrowParens: true,
            },
        },
    },
});
