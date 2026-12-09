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
        public: {},
    },
    compatibilityDate: "2026-12-08",

    nitro: {
        compressPublicAssets: true,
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
