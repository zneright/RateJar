# RateJar: one service that hosts the API, the keeper loop and the built web app.
# Build:  docker build -t ratejar .
# Run:    docker run --env-file .env -p 8787:8787 -v ratejar-data:/data ratejar
# Secrets come from the host's environment at runtime, never from the image.

FROM node:22.14-bookworm-slim AS build
WORKDIR /app
# better-sqlite3 falls back to a source build when no prebuilt binary matches.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY tsconfig.base.json ./
COPY server server
COPY web web
COPY deployments deployments
RUN npm run build -w server && npm run build -w web \
  && npm prune --omit=dev \
  && rm -rf server/src web/src web/node_modules

FROM node:22.14-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    DATABASE_PATH=/data/ratejar.db \
    BLOB_DIR=/data/storage-blobs
COPY --from=build /app /app
# SQLite and encrypted receipt blobs live on a mounted volume. Hosts mount
# volumes owned by root, so the process keeps the image's default user.
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
