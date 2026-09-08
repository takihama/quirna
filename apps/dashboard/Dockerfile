# apps/dashboard — static console, served by a tiny Bun server that injects
# QUIRNA_GOOGLE_CLIENT_ID into index.html. Whole workspace copied in for the
# same reason as apps/api/Dockerfile (workspace symlink resolution), even
# though this app has no @quirna/* dependency of its own today.
#
# Build from the repo root:
#   docker build -f apps/dashboard/Dockerfile -t quirna-dashboard .

FROM oven/bun:1.4-slim AS install
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile

FROM oven/bun:1.4-slim AS runtime
WORKDIR /app
COPY --from=install /app /app
USER bun

ENV NODE_ENV=production
EXPOSE 3001

CMD ["bun", "run", "apps/dashboard/src/index.ts"]
