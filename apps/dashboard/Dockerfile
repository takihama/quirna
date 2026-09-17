# apps/dashboard — static console, served by a tiny Bun server that injects
# QUIRNA_GOOGLE_CLIENT_ID into index.html. The whole workspace is copied in
# because `@quirna/static-server` is a workspace:* package resolved as a
# node_modules symlink pointing at packages/static-server — it has to exist
# at the same relative path at runtime, not just at install time.
#
# Build from the repo root:
#   docker build -f apps/dashboard/Dockerfile -t quirna-dashboard .
#
# Layer order is load-bearing — see apps/api/Dockerfile for the full story.
# Short version: dependencies and source used to share one 617MB layer, so
# every deploy wrote 800MB of new image that shared nothing with the last
# one. Deps first in their own layer, source last.

FROM oven/bun:1.4-slim AS install
WORKDIR /app

# Manifests before source, so the install is reused whenever only code
# changed. Every workspace member's package.json has to be here — bun.lock
# pins the whole workspace set and `--frozen-lockfile` fails if one is
# missing, even for an app this image never runs.
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/cli/package.json apps/cli/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/mobile/package.json apps/mobile/
COPY apps/site/package.json apps/site/
COPY packages/sdk/package.json packages/sdk/
COPY packages/shared/package.json packages/shared/
COPY packages/static-server/package.json packages/static-server/
COPY examples/package.json examples/
RUN bun install --frozen-lockfile

FROM oven/bun:1.4-slim AS runtime
WORKDIR /app

# The heavy layer, invalidated only by `bun.lock`.
COPY --from=install /app/node_modules ./node_modules
# A few KB holding the @quirna/static-server symlink. Must land before the
# source layer or it would invalidate it.
COPY --from=install /app/apps/dashboard/node_modules ./apps/dashboard/node_modules

# Source last: the only layer a code-only deploy rewrites.
COPY . .

USER bun

ENV NODE_ENV=production
EXPOSE 3001

CMD ["bun", "run", "apps/dashboard/src/index.ts"]
