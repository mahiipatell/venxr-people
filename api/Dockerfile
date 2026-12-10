# Venxr People API. Build from the repository root:
#   docker build -f api/Dockerfile -t venxr-people-api .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY app/package.json app/
RUN npm ci --workspace=api --workspace=shared --include=dev
COPY shared shared
COPY api api
RUN npm run build --workspace=api

FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY app/package.json app/
RUN npm ci --workspace=api --workspace=shared --omit=dev && npm cache clean --force

FROM node:22-alpine
ENV NODE_ENV=production PORT=4000 SAMPLE_DATA_DIR=/repo/data/sample
WORKDIR /repo
COPY --from=deps /repo/node_modules node_modules
COPY api/package.json api/
COPY shared shared
COPY --from=build /repo/api/dist api/dist
# Migrations are read from src/db/migrations at start-up.
COPY api/src/db/migrations api/src/db/migrations
COPY data/sample data/sample
WORKDIR /repo/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health >/dev/null || exit 1
CMD ["node", "--enable-source-maps", "dist/index.js"]
