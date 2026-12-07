# syntax=docker/dockerfile:1.7
# -----------------------------------------------------------------------------
# Supermarket POS API - multi-stage image
#   build    : installs all deps, generates the Prisma client, compiles TS
#   migrate  : one-off job image - applies migrations and runs the seed
#   runtime  : minimal production image (prod deps + compiled JS, non-root)
# -----------------------------------------------------------------------------
ARG NODE_VERSION=24-alpine

# ---- dependencies (all, for building) ----------------------------------------
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Scripts are skipped here: postinstall (prisma generate) runs explicitly below.
RUN npm ci --ignore-scripts

# ---- build -------------------------------------------------------------------
FROM deps AS build
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
# prisma.config.ts reads DATABASE_URL; generation does not connect, so a placeholder is enough.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate \
 && npx tsc -p tsconfig.build.json

# ---- migrate job (has the Prisma CLI and tsx for the seed) --------------------
FROM build AS migrate
ENV NODE_ENV=production
# Same user and data folder as the runtime image: the seed copies sample product
# pictures into the shared data volume, which must stay writable for the API.
RUN addgroup -S app && adduser -S app -G app \
 && mkdir -p /app/data && chown app:app /app/data
CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed"]

# ---- production dependencies only ----------------------------------------------
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- runtime -------------------------------------------------------------------
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production
WORKDIR /app
# /app/data holds uploaded product images (mounted as a volume by docker-compose).
RUN addgroup -S app && adduser -S app -G app \
 && mkdir -p /app/data && chown app:app /app/data
COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app package.json ./
USER app
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-4000}/health" > /dev/null || exit 1
# SIGTERM from the orchestrator triggers graceful shutdown (src/server.ts).
CMD ["node", "dist/server.js"]
