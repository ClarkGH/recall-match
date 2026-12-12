# Cloud Run image (docs/runbook.md#deploy). Built from source so the image matches the lockfile.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
# postinstall runs `nuxt prepare`, which needs the sources; `pnpm build` prepares anyway.
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN pnpm build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production NITRO_HOST=0.0.0.0
COPY --from=build --chown=node:node /app/.output ./.output
USER node
# Cloud Run sets PORT; Nitro listens on it.
CMD ["node", ".output/server/index.mjs"]
