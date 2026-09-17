# apps/api — Bun serves TypeScript directly, no compile step. The whole
# workspace is copied in because @quirna/sdk and @quirna/shared are
# workspace:* packages resolved as node_modules symlinks pointing at
# packages/sdk and packages/shared — they have to exist at the same
# relative paths at runtime, not just at install time.
#
# Build from the repo root so the workspace context is visible:
#   docker build -f apps/api/Dockerfile -t quirna-api .

FROM oven/bun:1.4-slim AS install
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile

FROM oven/bun:1.4-slim AS runtime
WORKDIR /app
COPY --from=install /app /app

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
