# Lot Agent API, SQLite and background tasks run in the same process.

# ---------- Stage 1: build ----------
FROM node:22.23.4-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable

# Install deps first (better layer caching). Copy only manifests + lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json
COPY packages/desktop/package.json packages/desktop/package.json
COPY packages/miniprogram/package.json packages/miniprogram/package.json
# @types/node (including node:sqlite) is a workspace-root development dependency.
RUN pnpm --filter lot-agent --filter @lot-agent/server... install --frozen-lockfile

# Copy sources needed to build the Node app (web is built in Dockerfile.web).
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY packages/server packages/server

# Build order matters: server imports @lot-agent/core's compiled dist.
RUN pnpm --filter @lot-agent/core run build \
 && pnpm --filter @lot-agent/server run build

# ---------- Stage 2: production runtime ----------
FROM node:22.23.4-bookworm-slim AS runtime
ENV NODE_ENV=production LOT_HOST=0.0.0.0 LOT_DATA_DIR=/app/data
# Video composition (ffmpeg + ffprobe) and PPT thumbnails (PPT_PREVIEW=0 to disable).
# CJK fonts also support FFmpeg's libass subtitle renderer.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libreoffice-impress poppler-utils fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN corepack enable

# Reinstall production-only dependencies from the lockfile (deterministic, slim).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json
COPY packages/desktop/package.json packages/desktop/package.json
COPY packages/miniprogram/package.json packages/miniprogram/package.json
RUN pnpm --filter @lot-agent/server... install --prod --frozen-lockfile --ignore-scripts

# Compiled output + runtime assets (config + skills are read at startup).
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/packages/server/dist packages/server/dist
COPY config config
COPY skills skills
# Static assets read at runtime (e.g. the CJK font embedded into generated PDFs).
COPY assets assets

# Docker initializes a fresh named volume with this directory's uid and permissions.
RUN install -d -o node -g node -m 0700 data data/assets data/documents data/uploads data/tmp

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER node
EXPOSE 3000

# The endpoint is available after the local database and task queue are initialized.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["entrypoint.sh"]
