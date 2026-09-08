# apps/site — public marketing page (quirna.com), served by a tiny Bun
# server that injects QUIRNA_PUBLIC_API_URL into index.html. Whole workspace
# copied in for the same reason as apps/api/Dockerfile (workspace symlink
# resolution), even though this app has no @quirna/* dependency of its own.
#
# Build from the repo root:
#   docker build -f apps/site/Dockerfile -t quirna-site .

FROM oven/bun:1.4-slim AS install
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile

FROM oven/bun:1.4-slim AS runtime
WORKDIR /app
COPY --from=install /app /app
USER bun

ENV NODE_ENV=production
EXPOSE 3002

CMD ["bun", "run", "apps/site/src/index.ts"]
