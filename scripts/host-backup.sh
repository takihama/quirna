#!/bin/bash
#
# Hourly SQLite snapshot for quirna-api, driven from host cron.
#
# INTERIM — see ZUR-61. ADR-0021 specifies a Coolify scheduled task writing
# to a second volume, and that remains the destination. This exists because
# that task was never created and production consequently had *no* backups
# at all: not "no off-site copy", none. A cron on the host needs nothing but
# SSH, so it closes the gap today rather than whenever the panel is to hand.
#
# It lives in the repo rather than only on the box on purpose. A backup job
# that exists solely as state inside a panel nobody can see is what produced
# ZUR-61 in the first place — the checklist claimed snapshots were running
# for five days while nothing was.
#
# Replace with the Coolify scheduled task when convenient, and when you do,
# remove /usr/local/bin/quirna-backup.sh and its crontab line from the host.
#
# Install (as root on the VPS):
#   install -m 755 scripts/host-backup.sh /usr/local/bin/quirna-backup.sh
#   ( crontab -l 2>/dev/null; \
#     echo '17 * * * * /usr/local/bin/quirna-backup.sh >> /var/log/quirna-backup.log 2>&1' \
#   ) | crontab -
#
# Runs at :17 rather than :00 so it does not land on the same minute as every
# other hourly job on the box.

set -euo pipefail

DEST=/var/backups/quirna
KEEP=168 # hourly for 7 days; the database is well under a megabyte
STAGING_HOST=/data/quirna-api/.snapshot-staging
STAGING_CONTAINER=/app/data/.snapshot-staging

# Found by Coolify's `resourceName` label, never by container name: the name
# carries a deploy-id suffix (`242bxeche...-230254361423`) that changes on
# every redeploy, so a name match would silently stop working after a deploy
# — the exact failure mode this script exists to prevent.
CID=$(docker ps -q --filter label=coolify.resourceName=quirna-api | head -1)
if [ -z "$CID" ]; then
  echo '{"event":"backup.failed","reason":"quirna-api container not running"}' >&2
  exit 1
fi

mkdir -p "$DEST"
# Snapshots carry session and API-key hashes and, when the signing key is not
# pinned in the environment, the private key itself. Root-only.
chmod 700 "$DEST"

# The real thing, not a `cp`: scripts/backup.ts does VACUUM INTO (consistent
# against a live writer, and it folds in the WAL, which a file copy does not)
# and verifies the result with integrity_check before counting it. /app/data
# is a bind mount of /data/quirna-api, so the file lands on the host without
# a docker cp; KEEP=1 inside the container because rotation happens below,
# against the real destination.
docker exec \
  -e QUIRNA_BACKUP_DIR="$STAGING_CONTAINER" \
  -e QUIRNA_BACKUP_KEEP=1 \
  "$CID" bun run scripts/backup.ts

# Off the database's own directory immediately: a snapshot sitting beside the
# file it copies dies in the same accident it exists to survive (ADR-0021).
# Still the same disk — that is what the off-site item in ZUR-61 is for.
shopt -s nullglob
for snapshot in "$STAGING_HOST"/quirna-*.sqlite; do
  mv "$snapshot" "$DEST"/
done

# Rotate: the newest KEEP survive. Names sort chronologically because the
# timestamp is ISO-8601.
ls -1t "$DEST"/quirna-*.sqlite 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f

printf '{"event":"backup.rotated","kept":%s}\n' \
  "$(ls -1 "$DEST"/quirna-*.sqlite 2>/dev/null | wc -l | tr -d ' ')"
