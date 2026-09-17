# apps/api — Bun serves TypeScript directly, no compile step. The whole
# workspace is copied in because @quirna/sdk and @quirna/shared are
# workspace:* packages resolved as node_modules symlinks pointing at
# packages/sdk and packages/shared — they have to exist at the same
# relative paths at runtime, not just at install time.
#
# Build from the repo root so the workspace context is visible:
#   docker build -f apps/api/Dockerfile -t quirna-api .
#
# Layer order here is load-bearing, not style. This image used to be one
# 617MB `COPY /app /app` holding dependencies and source together, so every
# deploy — even a one-line change — wrote a fresh 617MB layer that shared
# nothing with the previous image. Thirty-three images from a day and a half
# of deploys were filling the VPS disk on their own.
#
# So: dependencies first, in their own layer, and source last. The heavy
# layer is rebuilt only when `bun.lock` changes; a code-only deploy adds a
# few megabytes on top of a layer Docker already has.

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

# The 580MB that only `bun.lock` should ever invalidate.
COPY --from=install /app/node_modules ./node_modules
# Per-member node_modules are a few KB each — they hold the @quirna/*
# symlinks that make `import "@quirna/shared"` resolve from inside a
# workspace package. Tiny, but they must land before the source layer or
# they would invalidate it.
COPY --from=install /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=install /app/packages/sdk/node_modules ./packages/sdk/node_modules
COPY --from=install /app/packages/shared/node_modules ./packages/shared/node_modules

# Source last: the only layer a code-only deploy rewrites.
COPY . .

# data/quirna.sqlite lives on a mounted volume in prod (see
# docker-compose.yml / docs/production-launch-todo.md §2) — this just makes
# sure the directory exists and is writable by the non-root `bun` user
# baked into the base image before the app tries to open the db file.
RUN mkdir -p /app/data && chown -R bun:bun /app/data
USER bun

ENV NODE_ENV=production
EXPOSE 3000

# `restart: unless-stopped` only reacts to the process *exiting*. A process
# that is alive but wedged — event loop blocked, SQLite unreadable because the
# volume went away — keeps its container "running" forever and nothing
# notices. /health queries SQLite and 503s when it can't, so it catches that
# case; this is what actually asks. `bun -e` rather than curl because the
# slim base image has no curl, and the try/catch turns a refused connection
# into a clean exit 1 instead of an unhandled rejection.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD bun -e 'try { const r = await fetch("http://127.0.0.1:" + (Bun.env.PORT || 3000) + "/health"); process.exit(r.ok ? 0 : 1) } catch { process.exit(1) }'

CMD ["bun", "run", "apps/api/src/index.ts"]
