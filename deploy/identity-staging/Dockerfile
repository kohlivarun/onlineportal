FROM node:24.24.0-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

FROM base AS web
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build -- --outDir /build/site

FROM base AS api-build
WORKDIR /build
COPY backend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY backend/ ./
RUN npm run build

FROM base
ENV NODE_ENV=production
WORKDIR /srv/classroom
COPY --from=api-build /build/package*.json ./
COPY --from=api-build /build/node_modules ./node_modules
COPY --from=api-build /build/dist ./dist
COPY --from=api-build /build/prisma ./prisma
COPY --from=api-build /build/prisma7.config.ts ./
COPY --from=web /build/site ./site
COPY deploy/identity-staging/grant-runtime.mjs ./
USER node
CMD ["node", "dist/server.js"]
