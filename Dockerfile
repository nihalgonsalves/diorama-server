FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base

WORKDIR /usr/src/app

COPY ./package.json ./
# hadolint ignore=DL3016 # pinned in package.json
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
COPY pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches/ patches/
COPY packages/protocol/package.json packages/protocol/
COPY packages/core/package.json packages/core/
COPY packages/storage/package.json packages/storage/
COPY packages/storage-cloudflare/package.json packages/storage-cloudflare/
COPY packages/storage-postgres/package.json packages/storage-postgres/
COPY packages/storage-s3/package.json packages/storage-s3/
COPY packages/storage-sqlite/package.json packages/storage-sqlite/
COPY packages/storage-tests/package.json packages/storage-tests/
COPY packages/logging/package.json packages/logging/
COPY packages/telemetry/package.json packages/telemetry/
COPY packages/design-tokens/package.json packages/design-tokens/
COPY apps/server/package.json apps/server/
COPY apps/content/package.json apps/content/

FROM base AS content-browser

# Content's own dependencies, but only the protocol package's among its workspace dependencies:
# the browser code imports nothing else.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter @diorama-server/content --filter "@diorama-server/protocol..."

COPY packages/protocol/ packages/protocol/
COPY apps/content/browser/ apps/content/browser/
COPY apps/content/src/build.ts apps/content/src/
RUN pnpm --filter @diorama-server/content build

# Waku builds with Vite, which follows tsconfig.base.json to the root's shared tsconfig package.
FROM base AS server-dependencies

RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter "@diorama-server/server..." --filter "@diorama-server/content..." --filter diorama-server

FROM server-dependencies AS server-build

COPY packages/ packages/
COPY apps/server/ apps/server/
RUN pnpm --filter @diorama-server/server build

FROM server-dependencies AS dev

COPY packages/ packages/
COPY apps/server/ apps/server/
COPY apps/content/ apps/content/
COPY --from=content-browser /usr/src/app/apps/content/build apps/content/build/

ENV NODE_ENV=development
EXPOSE 4000

CMD ["pnpm", "--filter", "@diorama-server/server", "dev"]

# The built server bundles its dependencies: these are the content server's and the migrations'.
FROM base AS builder

RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --prod --filter "@diorama-server/content..." --filter "@diorama-server/storage..."

COPY packages/ packages/
COPY apps/content/ apps/content/
COPY --from=content-browser /usr/src/app/apps/content/build apps/content/build/
COPY --from=server-build /usr/src/app/apps/server/dist apps/server/dist/
RUN mkdir -m 700 /data

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661

WORKDIR /opt/app

COPY --from=builder /usr/src/app ./
# A new volume here gets this owner, so the servers can write to it.
COPY --from=builder --chown=nonroot:nonroot /data /data

COPY <<EOF server.js
import "./apps/server/dist/serve-node.js";
EOF
COPY <<EOF content.js
import "./apps/content/src/index.ts";
EOF
COPY <<EOF migrate.js
import "./packages/storage/src/migrate-command.ts";
EOF

ARG COMMIT_SHA=""
ENV COMMIT_SHA=$COMMIT_SHA

ENV NODE_ENV=production
ENV NODE_OPTIONS=--enable-source-maps

# hadolint ignore=DL3066 # `nonroot` image, `nonroot` USER
USER nonroot
EXPOSE 4000

CMD ["server"]
