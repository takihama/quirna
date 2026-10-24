# Backup runbook

How the Quirna database is backed up **today**, how to check it is actually
running, and how to restore it.

[ADR-0021](./adr/0021-quedarse-en-sqlite-indices-y-backups.md) records *why*
the design is what it is. This file records what is wired up in production
right now, which is not the same thing — see [Divergence from
ADR-0021](#divergence-from-adr-0021) below.

**Last verified end to end: 2026-09-17.**

> **Planned (2026-10-23): this describes the UpCloud server, which no longer
> answers.** Production is planned to move to an OVH VPS
> (`docs/vps-setup-playbook.md`). There, SSH is `ssh quirna` as `ubuntu` over
> Tailscale, so every `ssh root@85.9.193.19 '…'` below becomes
> `ssh quirna 'sudo …'` (root's crontab: `sudo crontab -l`), and the key is
> `~/.ssh/quirna_ovh` instead of `~/.ssh/quirna_upcloud`. The flow, paths and
> restore steps are otherwise unchanged. Off-site (R2 + `age`) is planned in
> the playbook §13. Update this file to the real state when the new server
> runs.
>
> **2026-10-24 (Daniel, via Quirna CoS):** the planned OVH IPv4 is
> `40.160.103.34` (`quirna-va1`, Beauharnois). DNS has not moved, and the
> commands below still describe the old host. Off-site, when built, is
> free-plan R2 only (no paid R2) with a 30-day bucket lock (playbook §13).
> There is no saved copy of the 2026-09-10 private JWK. The new host mints
> a new kid and keeps public `k_2026-09-10` from the 2026-09-18 snapshot.
> JWKS must list both kids (playbook §12). IPv6 and the Tailscale IP are
> still unknown.

---

## The short version

| | |
|---|---|
| **What** | The whole SQLite database, one file per snapshot |
| **How often** | Hourly, at :17 |
| **Where** | `/var/backups/quirna/` on the VPS, mode `0700`, root only |
| **Retention** | 168 snapshots ≈ 7 days |
| **RPO** | One hour |
| **Off-site** | ❌ **None.** Same disk as the database. See [What this does not cover](#what-this-does-not-cover) |
| **Driven by** | Host cron → `/usr/local/bin/quirna-backup.sh` (from `scripts/host-backup.sh`) |

---

## The flow, step by step

```
cron (:17, root on the VPS)
  └─ /usr/local/bin/quirna-backup.sh
       ├─ finds the api container by label  coolify.resourceName=quirna-api
       ├─ docker exec → bun run scripts/backup.ts
       │    with QUIRNA_BACKUP_DIR=/app/data/.snapshot-staging
       │         QUIRNA_BACKUP_KEEP=1
       │    ├─ VACUUM INTO  →  quirna-<ISO timestamp>.sqlite
       │    ├─ reopens the snapshot, PRAGMA integrity_check
       │    └─ deletes it and exits non-zero if the check fails
       ├─ moves the file off the database's own directory
       │    /data/quirna-api/.snapshot-staging/  →  /var/backups/quirna/
       ├─ rotates: the newest 168 survive
       └─ appends one JSON line to /var/log/quirna-backup.log
```

Four details in there are load-bearing, and each exists because the obvious
alternative is broken:

**The container is found by label, never by name.** Coolify names containers
with a deploy-id suffix — `242bxeche5nmcoldvisr6kdo-230254361423` — that
changes on every redeploy. A name match would silently stop backing up after
the next deploy, and nothing would report an error, because the script would
simply find no container. `coolify.resourceName=quirna-api` is stable across
deploys.

**`VACUUM INTO`, never `cp` or `scp`.** This is the trap, and it is worth
understanding before you reach for the obvious thing during an incident. The
database runs in WAL mode, so recent writes live in `quirna.sqlite-wal`, not
in `quirna.sqlite`. On 2026-09-17 the main file was **4 KB** while the WAL
held **2 MB** — everything. Copying `quirna.sqlite` on its own would have
produced an empty database that looks valid, and you would not find out until
a restore. `VACUUM INTO` takes a read transaction, folds in the WAL, and
writes one consistent defragmented file with no sidecars.

**The snapshot is read back and integrity-checked before it counts**, and
discarded if it fails, so rotation can never retire a good snapshot in favour
of a broken one. A backup nobody verified is not a backup.

**The file is moved out of `/data/quirna-api/` immediately.** That directory
is the bind mount holding the live database. A snapshot sitting beside the
file it copies dies in the same accident it exists to survive.

---

## Is it actually running?

Do not trust this document. Ask the machine.

```bash
ssh root@85.9.193.19 'ls -la /var/backups/quirna/ | tail -5; tail -3 /var/log/quirna-backup.log'
```

Healthy output is a file from within the last hour, and log lines like:

```json
{"event":"backup.ok","file":"quirna-2026-09-18T01-01-51-839Z.sqlite","bytes":290816,"kept":1,"pruned":0}
{"event":"backup.rotated","kept":1}
```

To force a run instead of waiting for :17:

```bash
ssh root@85.9.193.19 '/usr/local/bin/quirna-backup.sh'
```

And to confirm the cron line is still there at all:

```bash
ssh root@85.9.193.19 'crontab -l | grep quirna'
# 17 * * * * /usr/local/bin/quirna-backup.sh >> /var/log/quirna-backup.log 2>&1
```

### Checking a snapshot is restorable, not just present

An existing file is not evidence. This reads one back through `bun:sqlite`
inside the api container, which is the same engine that will open it during a
restore:

```bash
ssh root@85.9.193.19 'C=$(docker ps -q --filter label=coolify.resourceName=quirna-api)
  docker cp /var/backups/quirna/<snapshot>.sqlite $C:/tmp/s.sqlite
  docker exec $C bun -e "
    const { Database } = require(\"bun:sqlite\");
    const db = new Database(\"/tmp/s.sqlite\", { readonly: true });
    console.log(db.query(\"PRAGMA integrity_check\").get());
    console.log(db.query(\"SELECT count(*) AS c FROM users\").get());
  "'
```

---

## Restoring

### In production

```bash
# 1. Stop the API so nothing writes while you swap the file.
ssh root@85.9.193.19 'docker stop $(docker ps -q --filter label=coolify.resourceName=quirna-api)'

# 2. Put the snapshot in place, and remove the sidecars — a stale -wal
#    beside a restored database will be replayed over it.
ssh root@85.9.193.19 '
  cp /var/backups/quirna/<snapshot>.sqlite /data/quirna-api/quirna.sqlite
  rm -f /data/quirna-api/quirna.sqlite-wal /data/quirna-api/quirna.sqlite-shm
  chown 1000:1000 /data/quirna-api/quirna.sqlite'

# 3. Start it again. migrate() runs at boot and is a no-op on a current snapshot.
ssh root@85.9.193.19 'docker start <container>'

# 4. Confirm.
curl -s https://api.quirna.com/health
```

Step 2's `rm` is not optional. Leaving a `-wal` from the *old* database next
to the *restored* one means SQLite replays those transactions on first open,
partially undoing the restore.

### Locally, from a downloaded snapshot

```bash
scp -i ~/.ssh/quirna_upcloud root@85.9.193.19:/var/backups/quirna/<snapshot>.sqlite ./data/quirna.sqlite
rm -f ./data/quirna.sqlite-wal ./data/quirna.sqlite-shm
bun run api
```

### What to verify after any restore

Row counts are the easy part. The property that actually matters is further
down: **a signed decision must still verify after the restore** (ADR-0016).
A restore that brings back the rows but loses signature validity has restored
the data and destroyed the evidence, which is the product. ADR-0021's restore
drill covers this and was executed on 2026-09-16.

---

## What this does not cover

**Snapshots are on the same disk as the database.** Be honest about what that
buys: it covers a bad migration, an accidental `DELETE`, an app bug, a
redeploy that eats the volume — the *likely* causes of data loss in a small
system. It does **not** cover the VPS dying, the disk failing, or the host
being compromised. It covers the probable, not the catastrophic.

The 2026-10 outage was exactly this case: the VPS stopped answering and
every snapshot was on it. The plan for off-site (bucket, scoped token, an
`age` key kept off the server, the job and a monthly restore drill) is in
`docs/vps-setup-playbook.md` §13 — planned, not built. **Decided
2026-10-24:** that bucket is free-plan Cloudflare R2 only (no paid R2),
with a 30-day bucket lock.

Off-site is step 2 of ADR-0021 and is tracked in **ZUR-61**. Destination:
Cloudflare R2, encrypted with `age` first — the snapshot holds session and
API-key hashes, so it cannot leave the host in the clear.

`scripts/backup.ts` reads `QUIRNA_BACKUP_REMOTE` and exits non-zero on
purpose, so nobody can set that variable and believe snapshots are leaving
the host when they are not.

### The signing key

On the old server the signing key was supplied through the environment
(`QUIRNA_SIGNING_PRIVATE_JWK` in Coolify), not minted into SQLite. Verified
2026-09-17: `platform_keys` holds `kid: k_2026-09-10` with an empty
`private_jwk`, meaning only the public half is stored. The boot line was:

```json
{"event":"api.signing_key","kid":"k_2026-09-10","source":"env"}
```

`source: database` or `generated` means the private key lives only in
SQLite, and off-site backups are urgent rather than important. While the
private key lived in Coolify, losing the disk cost the approval requests
and the audit trail, and previously issued signatures still verified.

**Decided 2026-10-24:** Daniel has no saved copy of that
`QUIRNA_SIGNING_PRIVATE_JWK`. The OVH restore mints a new kid. Public
`k_2026-09-10` comes back only from the 2026-09-18 snapshot's
`platform_keys`, and JWKS must list both kids (the old public key and the
new one). Signatures already issued under `k_2026-09-10` keep verifying;
nothing new is signed with that kid. On the new host the same
`api.signing_key` event must show `source: env` and the new kid.

Step-by-step mint + Coolify + JWKS verify: `docs/mint-signing-kid.md`.

---

## Divergence from ADR-0021

ADR-0021 specifies a **Coolify scheduled task** writing to a **second
volume** at `/app/backups`. That is still the intended design. What runs
today is host cron writing to `/var/backups/quirna`.

Why: the Coolify task was never created. The launch checklist claimed hourly
snapshots were in place while nothing had ever run — for five days — and the
gap was found on 2026-09-17 by looking at the server instead of at the
checklist. Creating the task needs Coolify API credentials plus a Cloudflare
Access service token, neither of which was to hand; a host cron needs only
SSH, so it closed the gap the same day.

The interim keeps the two properties that mattered most: the same
`scripts/backup.ts` (so `VACUUM INTO` and `integrity_check` are unchanged),
and snapshots that do not share a directory with the database. What it gives
up is being visible in the Coolify panel.

### Converging back

1. In Coolify, add a `quirna-backups` volume at `/app/backups` on
   `quirna-api` — a **separate** volume, not a subdirectory of the data one.
2. Set `QUIRNA_BACKUP_DIR=/app/backups`. Redeploy; Coolify does not reload
   env vars in place.
3. Create the scheduled task: `bun run scripts/backup.ts`, hourly.
4. **Wait an hour and confirm a snapshot exists and passes
   `integrity_check`.** Do not skip this. Skipping exactly this step is how
   the original gap went unnoticed for five days.
5. Only once step 4 passes, remove the interim:
   ```bash
   ssh root@85.9.193.19 'crontab -l | grep -v quirna-backup | crontab -
     rm -f /usr/local/bin/quirna-backup.sh'
   ```
   and delete `scripts/host-backup.sh` from the repo.
6. Move the existing snapshots from `/var/backups/quirna/` if you want the
   history, or delete them once the new location has a week of its own.

---

## A rule this cost us

**Tick the capability when it is running in production, not when the script
is written.**

`scripts/backup.ts` was real, tested, and had a documented restore drill.
Every word written about it was true. It had simply never been scheduled, and
the checklist said it had — with the item that would have scheduled it
sitting unticked two lines below. Working code is not a working backup.

---

## Known wrinkles

- Snapshots are owned by uid `1000` (the container's `bun` user) rather than
  root, because `backup.ts` writes them inside the container. They are still
  protected: `/var/backups/quirna` is `0700` and root-owned, so no other user
  can traverse into it.
- `/var/log/quirna-backup.log` is not rotated. It grows by two JSON lines an
  hour (~150 bytes), so it is years away from mattering — but it is unbounded.
- The pre-wipe snapshot from 2026-09-17, taken before production was cleared
  for the end-to-end test, is at `~/quirna-backups/quirna-prod-2026-09-18.sqlite`
  on Daniel's Mac. It holds the original org, user and Slack integration. It
  is the only copy and it is not on the VPS.
