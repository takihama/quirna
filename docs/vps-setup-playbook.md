# VPS setup playbook

How to build Quirna's production server from zero, step by step. The target
is **OVHcloud VPS-1 in Vint Hill (US-EAST-VA)**.

> **Status: planned, nothing done yet (2026-10-23).** No OVH server exists
> yet, no DNS has changed, and nothing below has been run. The IPs are
> placeholders: `<NEW_IPV4>`, `<NEW_IPV6>`, `<TAILNET_IP>`. When a step is
> actually done on the server, record it in
> [ADR-0027](./adr/0027-seguridad-del-vps.md) (the source of truth for how
> the server is secured) in the same PR or the same day, and tick it in
> [`production-launch-todo.md`](./production-launch-todo.md).

**History, in short.** Production ran on UpCloud (`quirna-nyc1`, US-NYC1, 2
vCPU / 4 GB / 50 GB, `85.9.193.19`) from 2026-09-10. The account never left
trial mode (ZUR-40), so its cloud firewall could never be edited. By the
2026-10 audit the VPS was unreachable, and the only backups were on the VPS
itself. The one copy of the data that survives is a pre-wipe snapshot on
Daniel's Mac (§11). The full UpCloud run is in this file's git history
(before this PR) and in ADR-0027's Context.

## 1. The server

| | |
|---|---|
| Provider / plan | OVHcloud US, **VPS-1**: 2 vCore, 4 GB RAM, 40 GB NVMe |
| Location | Vint Hill, Virginia (US-EAST-VA) |
| OS | Ubuntu 24.04 LTS (image's default user `ubuntu`, root login disabled) |
| Cost | 12 months prepaid, **USD 54.48 total**. Daniel creates the account and pays |
| Name | `quirna-va1` (`<project>-<region>`; see Open questions) |
| IPs | `<NEW_IPV4>`, `<NEW_IPV6>` (public), `<TAILNET_IP>` (Tailscale) |

**Disk is 40 GB, not 50.** After a day of deploys UpCloud sat at 24 GB used.
Coolify's daily Docker cleanup is what keeps it there (§7), and the disk
alert in §14 is not optional.

### Who does what

- **Daniel only:**
  - the OVH account, payment and order;
  - all DNS and Cloudflare changes (§15);
  - approving the GitHub App;
  - holding the `age` private key and the signing key (§12, §13).
- **Anyone with Daniel's SSH key and the tailnet:** every step on the
  server.

### Order

1. Order the VPS with the SSH key (§2).
2. Harden SSH (§3).
3. Join Tailscale (§4).
4. Set up the firewalls (§5, §6).
5. Install Coolify (§7) and add the lockdown (§8).
6. Cut DNS over for `coolify.` (§15, step 2). The GitHub App's callback
   needs it.
7. Create the GitHub App (§9).
8. Create the three apps (§10).
9. Restore the data and the signing key (§11, §12).
10. Set up backups (§13) and monitoring (§14).
11. Cut DNS over for the apps (§15).
12. Verify (§16).

## 2. SSH key and first login

On the Mac, one key for this server:

```bash
ssh-keygen -t ed25519 -C "quirna-ovh" -f ~/.ssh/quirna_ovh
pbcopy < ~/.ssh/quirna_ovh.pub      # public half only
```

Paste the public key into the OVH order form, so the image installs it for
`ubuntu` and never emails a password. If the order went through without
one: log in once with the emailed password, add the key to
`~/.ssh/authorized_keys`, then continue with §3.

```bash
ssh -i ~/.ssh/quirna_ovh ubuntu@<NEW_IPV4>
sudo apt update && sudo apt full-upgrade -y && sudo reboot
```

**Set a local password for `ubuntu`** and keep it in the password manager.
Once SSH stops accepting passwords it is only used on the OVH KVM console,
which is the emergency door (§6, "Emergency access"):

```bash
sudo passwd ubuntu
```

## 3. SSH hardening (closes ZUR-65 / ADR-0027 §5)

Goal: log in as `ubuntu` with a key, use `sudo` for root, and never log in as
root over SSH from the outside.

The image's `ubuntu` user already has `sudo`. Check `sudo -n true`; if it
asks for a password, keep it that way and type it. The Coolify connection
below does not use `ubuntu`.

`/etc/ssh/sshd_config.d/10-quirna.conf`:

```
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no

# Coolify manages "this machine" by SSHing as root from its own container
# to the host. Allow that one path, key-only, from loopback and Docker's
# private networks. Nothing from the internet matches.
Match Address 127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12
    PermitRootLogin prohibit-password
```

```bash
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin) '   # no / no
```

**Keep your current session open** and test a fresh `ssh` in a second
terminal before closing it.

The `Match` block is the one deviation from a plain `PermitRootLogin no`.
Coolify 4's "This machine" server connects as `root` through
`host.docker.internal`. Without the block, deploys stop. Check the real
subnet once Coolify is installed (`docker network inspect coolify`) and
narrow the block to it.

The other option is Coolify's non-root user support, which needs
passwordless `sudo` for that user. That is root-equivalent anyway, so it buys
nothing. `security-scan.sh` reads the global value (`sshd -T`), which stays
`no`.

`/root/.ssh/authorized_keys` ends up holding **only** Coolify's own key. The
Mac's key lives on `ubuntu`.

## 4. Tailscale

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname quirna-va1
tailscale ip -4      # this is <TAILNET_IP>
```

- In the Tailscale admin console, open the machine and choose **Disable key
  expiry**. Otherwise it drops off the tailnet after 180 days.
- Remove the dead `quirna-nyc1` node (`100.95.25.81`) from the tailnet.
- Tailscale's UDP port is **41641**. Inbound is optional: without it, peers
  fall back to DERP relays over outbound TCP 443. Allow it anyway so
  connections are direct (§5, §6).
- The Mac's `~/.ssh/config`:

  ```
  Host quirna
      HostName <TAILNET_IP>
      User ubuntu
      IdentityFile ~/.ssh/quirna_ovh
  ```

  Every `ssh quirna` in the repo then goes over Tailscale.

## 5. Host firewall

What may reach the server:

| From | To | How it's enforced |
|---|---|---|
| Internet | 80, 443 (Traefik) | Open. After the DNS cutover, ideally **Cloudflare ranges only** (below) |
| Internet | UDP 41641 (Tailscale) | Open |
| Tailnet | 22 (SSH), 8000/6001/6002 (Coolify) | Open on `tailscale0` |
| Internet | 22, 8000, 6001, 6002, 8080, anything else | Dropped |

There are two mechanisms, because Docker bypasses `ufw` (ADR-0027 Context):

**a) SSH and host ports: `ufw`.** SSH is not a Docker port, so `ufw` works
for it:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow in on tailscale0 to any port 22 proto tcp
sudo ufw allow from 10.0.0.0/8 to any port 22 proto tcp      # Coolify → host (§3)
sudo ufw allow from 172.16.0.0/12 to any port 22 proto tcp   # idem, narrow after §7
sudo ufw allow 41641/udp
sudo ufw allow 80,443/tcp    # documentation only: Docker publishes these anyway
sudo ufw enable              # from a session over Tailscale, with the KVM console at hand
```

**b) Docker-published ports: `scripts/host-firewall.sh` and
`quirna-firewall.service`.** They drop internet traffic to 8000/6001/6002/8080
in `DOCKER-USER`. Install them as the script header says.

**The OVH adaptation.** The script matched `eth+` (UpCloud's names). Ubuntu
24.04 on an OVH VPS names the public NIC differently, usually `ens3`. Check
with `ip -br link`. A rule on `eth+` would match nothing **and still look
installed**. The script now reads the pattern from `QUIRNA_PUBLIC_IFACES`
(default `eth+`, so a server that's already running is unchanged), and the
unit loads `/etc/default/quirna-firewall` if it exists:

```bash
echo 'QUIRNA_PUBLIC_IFACES=ens+' | sudo tee /etc/default/quirna-firewall
sudo install -m 755 scripts/host-firewall.sh /usr/local/sbin/quirna-firewall.sh
sudo install -m 644 scripts/quirna-firewall.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now quirna-firewall.service
sudo quirna-firewall.sh status    # rules on ens+, IPv4 and IPv6
```

Then, from the Mac **off** Tailscale, `nc -z -G 4 <NEW_IPV4> 8000` must fail.
`tailscale0` and the Docker bridges are not touched, so the panel still
answers on `http://<TAILNET_IP>:8000`.

**80/443 from Cloudflare only (planned adaptation, not in the script).** Do
this only **after** the apps are re-proxied (§15, step 4). While records are
DNS-only, Let's Encrypt must reach port 80 directly. Design:

- Load https://www.cloudflare.com/ips-v4 and `/ips-v6` into two `ipset`s
  (`apt install ipset`).
- In `QUIRNA-DOCKER`, before `RETURN`, drop new TCP to `--ctorigdstport`
  80/443 on the public interface when the source is not in the set
  (`-m set ! --match-set cf4 src -j DROP`; use `cf6` for `ip6tables`).
- Refresh the sets weekly from a systemd timer. Cloudflare changes the list
  rarely, but it does change.
- Rollback is the same as the script's: unhook the chain.

This is a real change to `host-firewall.sh` with a lockout risk. It goes in
its own PR, with a `security-scan.sh` check (direct `curl --resolve` to
`<NEW_IPV4>:443` from a non-Cloudflare IP must time out) and an ADR-0027
update. Certificate renewal under the proxy has never been exercised; see
§15 and Open questions.

## 6. OVH Edge Network Firewall (optional second layer)

OVH puts a firewall in front of each public IP, in the Control Panel under
**Network → Public IP Addresses → `⁝` → Configure Edge Network Firewall**.
How it behaves, from OVH's guide
([Enabling and configuring the Edge Network Firewall](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/firewall-network),
last updated 2026-08-11):

- **It is stateless.** It does not remember that the server opened a
  connection. Replies to the server's own outbound traffic come back to
  random ephemeral ports and are dropped unless a rule allows them. OVH's
  own advice is a priority-0 rule: *TCP, any port, state `established`*.
  The same applies to UDP replies: DNS (source port 53) and NTP (source port
  123).
- **IPv4 only.** IPv6 is not filtered at all, so the host firewall (§5,
  which covers `ip6tables`) stays the real control.
- **It filters only traffic from outside OVH's network.** OVH-internal
  traffic is not filtered.
- **It cannot open ports**, only drop them. A rule set with only Accept rules
  is ineffective; it needs a final Deny.
- At most **20 rules per IP**, priorities 0–19, first match wins. Port ranges
  are supported since March 2026. Leave the **source port empty** on service
  rules.
- **It switches itself on during a DDoS** and stays on until the attack
  ends, even if you disabled it. So if you disable it, delete its rules too.
  Otherwise a stale rule set comes back in the middle of an attack.
- UDP fragments are always dropped, and QUIC is dropped at the edge
  regardless of rules. Neither matters here: WireGuard packets aren't
  fragmented, and Cloudflare reaches the origin over TCP.

Proposed rules, all with any source IP and no source port unless stated:

| Priority | Action | Protocol | Match |
|---|---|---|---|
| 0 | Accept | TCP | state `established` (replies to the server's outbound TCP: apt, Docker pulls, GitHub, Resend, Polar, R2, DERP) |
| 1 | Accept | UDP | source port 53 (DNS replies) |
| 2 | Accept | UDP | source port 123 (NTP replies) |
| 3 | Accept | UDP | destination port 41641 (Tailscale direct, and STUN replies to tailscaled's socket) |
| 4 | Accept | TCP | destination port 80 |
| 5 | Accept | TCP | destination port 443 |
| 6 | Accept | ICMP | (ping, path-MTU) |
| 19 | Deny | IPv4 | everything else |

- No rule for 22 or 8000: those come in over Tailscale, inside UDP 41641 or
  DERP-over-443.
- Cloudflare-only 443 doesn't fit here: 15 IPv4 ranges plus the rules above
  exceed 20. That restriction lives on the host (§5).
- Turn it on only after §16 passes. A mistake here looks like "the server is
  down" from everywhere except the KVM console.

### Emergency access

- **Tailscale down:** OVH Control Panel → the VPS → **KVM** console. Log in
  as `ubuntu` with the local password from §2. This doesn't depend on the
  server's network.
- **Server broken:** OVH **rescue mode** (reboots into a rescue system with
  the disk mounted).
- The ADR-0027 rollbacks still apply: remove `coolify-lockdown`, unhook
  `QUIRNA-DOCKER`, and `ufw disable` from the KVM console.

## 7. Coolify 4

Coolify's installer expects root, and the image has no root login, so use
`sudo -i`:

```bash
sudo -i
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
exit
```

Then, from the Mac on Tailscale:

1. Open `http://<TAILNET_IP>:8000`. Create the single admin account; the
   password goes in the password manager. **Turn on 2FA at once** (ADR-0027
   §3).
2. On the server step, choose **This machine**.
3. Settings → General → **URL**: `https://coolify.quirna.com`. The GitHub
   App's webhook and callback URLs depend on it.
4. Server → Settings, Docker cleanup:
   - `docker_cleanup_frequency` daily;
   - force cleanup on;
   - threshold **70** (40 GB disk, down from 80 on 50 GB);
   - **`delete_unused_volumes` off**. Keep it off.
5. Keep **zero** Coolify API tokens (ADR-0027 §3). Record the Coolify version
   in ADR-0027.

Coolify brings **Traefik** as its proxy (`coolify-proxy`), and Traefik
issues Let's Encrypt certificates per domain over HTTP-01 on port 80.

## 8. Coolify lockdown (ADR-0027 §1)

In the panel: **Servers → localhost → Proxy → Dynamic Configurations**. Add
`coolify-lockdown` with the exact YAML in ADR-0027 §1. It denies
`coolify.quirna.com` except `/webhooks/`, on both `http` and `https`, at
priority 1000.

Check from outside the tailnet once `coolify.` resolves (§15 step 2):

```bash
curl -sk -o /dev/null -w '%{http_code}\n' --resolve coolify.quirna.com:443:<NEW_IPV4> https://coolify.quirna.com/login   # 403
```

## 9. GitHub App (`takihama/quirna` only)

The old App's private key lived in the dead Coolify, so **create a new one**.
Coolify → Sources → **+ Add** → GitHub App:

- personal account (no organization), not system-wide, default github.com
  fields;
- a globally unique name (e.g. `quirna-coolify-va1`);
- install it on **Only select repositories → `takihama/quirna`**.

The manifest exchange needs `coolify.quirna.com` reachable with a real
certificate, so this comes after §15 step 2. The redirect lands under
`/webhooks/`, which the lockdown leaves open.

Afterwards, delete the old App in GitHub (Settings → Developer settings →
GitHub Apps). Its key is gone with the server.

## 10. The three apps

One Coolify project `Quirna`, environment `production`. All three apps
deploy from `takihama/quirna` through the GitHub App:

- branch **`production`** (ADR-0011);
- `build_pack: dockerfile`, base directory `/`;
- `dockerfile_location` must start with `/`.

| App | Domain | Dockerfile | Storage |
|---|---|---|---|
| `quirna-api` | `https://api.quirna.com` | `/apps/api/Dockerfile` | Volume mount, host `/data/quirna-api` → `/app/data` |
| `quirna-dashboard` | `https://console.quirna.com` | `/apps/dashboard/Dockerfile` | none |
| `quirna-site` | `https://quirna.com` | `/apps/site/Dockerfile` | none |

**The bind mount needs uid 1000.** Docker creates `/data/quirna-api` as
`root:root`, and the image's `bun` user (uid 1000) can't open SQLite in it
(`SQLITE_CANTOPEN`). Fix it once:

```bash
sudo mkdir -p /data/quirna-api && sudo chown -R 1000:1000 /data/quirna-api
```

### Environment variables (names only)

Set the values in Coolify from the password manager or the provider
consoles. Never paste them into a file, a chat or a PR. Coolify doesn't
reload env vars in place, so **redeploy** after any change.

**`quirna-api`**

- **Signing:** `QUIRNA_SIGNING_PRIVATE_JWK`, `QUIRNA_SIGNING_KID` (§12).
- **Admin:** `QUIRNA_ADMIN_TOKEN`.
- **URLs and origins:** `QUIRNA_PUBLIC_URL`, `QUIRNA_DASHBOARD_ORIGINS`,
  `QUIRNA_SITE_ORIGINS`.
- **Production safety:** `QUIRNA_DEV` (`0`),
  `QUIRNA_ALLOW_INSECURE_CALLBACKS` (`0`). Never set `QUIRNA_DEV_OTP`;
  boot-guard refuses dev flags in production.
- **Mail:** `RESEND_API_KEY`, `QUIRNA_INVITE_FROM`,
  `QUIRNA_WAITLIST_NOTIFY_TO`, `QUIRNA_OPERATOR_NOTIFY_TO`.
- **Google:** `QUIRNA_GOOGLE_CLIENT_ID`.
- **Slack:** `QUIRNA_SLACK_CLIENT_ID`, `QUIRNA_SLACK_CLIENT_SECRET`,
  `QUIRNA_SLACK_SIGNING_SECRET`.
- **Polar:** `QUIRNA_POLAR_ACCESS_TOKEN`, `QUIRNA_POLAR_WEBHOOK_SECRET`,
  `QUIRNA_POLAR_PRODUCT_ID`, `QUIRNA_POLAR_SERVER`.
- **Optional, defaults are fine:**
  - `QUIRNA_DB_PATH`;
  - `QUIRNA_LOG_LEVEL`, `QUIRNA_LOG_FORMAT`;
  - `QUIRNA_APP_SCHEME`;
  - the rate-limit pairs `QUIRNA_*_RATE_LIMIT` / `QUIRNA_*_RATE_WINDOW_MS`;
  - `QUIRNA_FAIR_USE_REQUESTS`, `QUIRNA_UNLIMITED_REQUEST_CEILING`.

**`quirna-dashboard`**: `QUIRNA_API_URL` (must be set: without it the Console
calls `127.0.0.1`), `QUIRNA_GOOGLE_CLIENT_ID`.

**`quirna-site`**: `QUIRNA_PUBLIC_API_URL`, `QUIRNA_CONSOLE_URL`.

**Losing the server means losing every value that lived only in its
Coolify.** Rotate what can be re-issued: `QUIRNA_ADMIN_TOKEN` (new random
value), `RESEND_API_KEY`, the Polar token and webhook secret, and the Slack
client secret, if no copy exists. Revoke the old ones at each provider. The
signing key is the one that can't simply be re-issued (§12).

## 11. Restore from the 2026-09-18 snapshot

The only surviving copy of production data is
`~/quirna-backups/quirna-prod-2026-09-18.sqlite` on Daniel's Mac (300 KB).
Read-only checks run on it on 2026-10-23:

- `integrity_check` = `ok`;
- journal mode `delete`, so the file is self-contained with no WAL to carry;
- 1 org, 1 user;
- newest Approval Request 2026-09-15, newest audit event 2026-09-16 23:59 UTC;
- `platform_keys` holds `k_2026-09-10` (public half only) and 2 signed
  Decisions with that kid.

**What it lacks:**

- Everything after it. It was taken on 2026-09-18 00:20 UTC, *before* the
  end-to-end wipe of production. The e2e test data, and every org, user,
  device, Decision, audit event and Polar or Slack change since, is gone.
- Phones enrolled after it must re-enroll, and every session is long
  expired.
- Billing state may disagree with Polar. Re-check the org's plan against
  Polar after the restore.
- It holds session and API-key hashes. Treat the file as a secret, and
  delete the copy in `/tmp` on the server once restored.

**Is this the state we want back?** It brings back the pre-wipe org, not
the post-wipe e2e state. See Open questions.

Steps, after `quirna-api` has been deployed once (so the container and
`/data/quirna-api` exist):

```bash
# Mac → server, over Tailscale
scp ~/quirna-backups/quirna-prod-2026-09-18.sqlite quirna:/tmp/quirna-restore.sqlite

ssh quirna 'sudo -i bash -s' <<'SH'
set -euo pipefail
C=$(docker ps -q --filter label=coolify.resourceName=quirna-api | head -1)
docker stop "$C"                                   # 1. nothing writes during the swap
install -o 1000 -g 1000 -m 600 /tmp/quirna-restore.sqlite /data/quirna-api/quirna.sqlite   # 2. place + chown
rm -f /data/quirna-api/quirna.sqlite-wal /data/quirna-api/quirna.sqlite-shm               # 3. no stale sidecars
docker start "$C"                                  # 4. migrate() brings the schema forward at boot
shred -u /tmp/quirna-restore.sqlite
SH
```

Verify:

- `curl -s https://api.quirna.com/health` returns `{"ok":true}`. Before DNS,
  use `--resolve api.quirna.com:443:<NEW_IPV4> -k`.
- The boot log has `api.signing_key` with the expected `kid` and `source:
  env` (§12).
- `/v1/.well-known/jwks.json` lists **`k_2026-09-10`** next to the current
  kid.
- A Decision signed before the move still verifies: run the restore-drill
  check in `docs/backup-runbook.md`.

Migrations added since 2026-09-18 run on boot (ADR-0021: append-only,
idempotent). Watch the first boot's log for a migration error before
anything else.

## 12. The signing key (ADR-0014, ADR-0016)

`QUIRNA_SIGNING_PRIVATE_JWK` lived only in the old Coolify's env vars (§10).
There are two cases.

**A. A copy exists** (the password manager, or wherever it was saved on
2026-09-10). Set the same `QUIRNA_SIGNING_PRIVATE_JWK`, with
`QUIRNA_SIGNING_KID=k_2026-09-10`. Nothing changes for anyone: old and new
signatures carry the same `kid`. This is the best case, and it's the first
thing to check.

**B. It is lost.** Mint a new key with a **new kid**. Never reuse
`k_2026-09-10`.

- **What the repo has for this.** There's no dedicated script. The API mints
  an Ed25519 key itself only when no env key is set, and that path stores the
  *private* key in SQLite, which is exactly what ADR-0016 and
  `production-launch-todo.md` §3 warn against. Generate it on the Mac
  instead, with Bun (which the repo already needs), and paste the output
  straight into Coolify:

  ```bash
  bun -e 'const { generateKeyPairSync } = require("node:crypto");
  const { privateKey } = generateKeyPairSync("ed25519");
  console.log(JSON.stringify(privateKey.export({ format: "jwk" })))' | pbcopy
  ```

  Set it as `QUIRNA_SIGNING_PRIVATE_JWK` with `QUIRNA_SIGNING_KID=k_<date of
  the move>` (the format the API uses), and save a copy in the password
  manager **the same day**. Don't echo it into a terminal or a file.
- **Why the kid must change.** With an env key, `keys.ts` does `INSERT OR
  IGNORE` of the public half under `QUIRNA_SIGNING_KID`, and `jwks()` puts
  the current key first under its kid. Reusing `k_2026-09-10` with a new key
  would **shadow the old public key in JWKS**. Every signature made before
  would then fail to verify.
- **Is the old public key still around?** Searched on 2026-10-23:
  - **Not in the repo.** No JWKS fixture, doc or SDK constant holds it; the
    only JWK in git is the placeholder in `.env.example`.
  - The Wayback Machine has no copy of `api.quirna.com/v1/.well-known/jwks.json`.
  - **It is in the 2026-09-18 snapshot.** `platform_keys` holds
    `k_2026-09-10` with its public half (and an empty private half).
  - Restoring that snapshot (§11) therefore keeps `k_2026-09-10` in
    `platform_keys`, which is never deleted, and JWKS keeps publishing it
    next to the new kid **forever**. That is ADR-0014's rule. Decisions and
    exports signed with it keep verifying.
- **The gap, honestly.**
  - With the private key lost, nothing new can be signed as `k_2026-09-10`.
  - Anything signed by the old server after the snapshot (2026-09-18 to the
    outage) is gone with its rows anyway. An export someone downloaded in
    that window still verifies, because its `kid` is in JWKS.
  - If production is rebuilt **without** restoring the snapshot, the public
    key exists nowhere public. Keep the snapshot file on the Mac (and in the
    off-site bucket, §13) as the record of `k_2026-09-10`. Publishing it then
    needs a one-off `INSERT` into `platform_keys`, which is a separate,
    reviewed change.
- Either way, write the new `kid`, its date and where its private copy lives
  (not the value) into ADR-0027 §3.

## 13. Backups

**On the host, first.** Install `scripts/host-backup.sh` exactly as its
header says. It is an hourly `VACUUM INTO` with `integrity_check`, written to
`/var/backups/quirna`, mode 700, with 168 kept. Use root's crontab:
`sudo crontab -e`. Then run it once by hand and read
`/var/log/quirna-backup.log`. **Tick nothing until a snapshot exists**
(`backup-runbook.md`, "A rule this cost us").

**Off-site: Cloudflare R2 + `age` (ZUR-20, ZUR-61). Planned, not built.**
The 2026-10 outage is exactly the case on-host snapshots can't cover.

1. **Bucket** (Daniel): a private R2 bucket `quirna-backups`, no public
   access. R2's free tier covers this size, but enabling R2 may ask for a
   payment method on the Cloudflare account. That is Daniel's call.
   - Add a lifecycle rule that deletes objects after 30 days.
   - Consider an R2 **bucket lock** (retention rule) of 7+ days, so a
     compromised server can't delete the history.
2. **Token** (Daniel): an R2 API token with **Object Read & Write on that
   one bucket only**. It goes in root's environment for the backup job,
   never in the repo or in Coolify's app env.
3. **Encryption key, kept off the server:**
   - On the Mac, `age-keygen -o ~/.config/quirna/backup-age.key`. Keep that
     file, plus a copy in the password manager.
   - Only the **public recipient** (`age1…`) goes on the server, e.g. in
     `/etc/quirna/backup.env`. A stolen server can then encrypt new backups
     but read none.
4. **Job:** extend the hourly host job, or add a second one at :47. It
   takes the newest local snapshot and runs
   `age -r <recipient> -o <file>.sqlite.age`, then uploads it with `rclone`
   (or `aws s3 cp --endpoint-url https://<account>.r2.cloudflarestorage.com`),
   then logs `backup.offsite.ok` or `backup.offsite.failed`.
   - A plaintext snapshot never leaves the host.
   - `scripts/backup.ts` still refuses `QUIRNA_BACKUP_REMOTE` on purpose; the
     upload is the host's job, not the app's.
   - The Coolify scheduled task (ADR-0021's "Converging back") can replace
     the cron later.
5. **Restore drill, monthly and after any change to the job:**
   - download the newest `.age` to the Mac;
   - `age -d -i ~/.config/quirna/backup-age.key`;
   - check `PRAGMA integrity_check` = `ok`;
   - open it with `bun run api` locally;
   - check that a signed Decision verifies against production JWKS.

   Record the date in `backup-runbook.md`. A backup nobody has restored is
   a hope.

The scripts for step 4 are a separate PR. That one updates ADR-0021,
`backup-runbook.md` and ADR-0027 §3 (the new token).

## 14. Monitoring: uptime only

ADR-0018 says *no observability vendor before GTM*, and lists **uptime
monitoring as postponed to GTM** (a GitHub Actions cron was considered and
rejected). After a production outage that nobody noticed, the proposal is a
narrow exception: **uptime only**.

- **`/health`:** a free external HTTP check on
  `https://api.quirna.com/health`, every 5 minutes, alerting Daniel by email.
  Free-tier candidates are UptimeRobot and Better Stack. Add `console.` and
  the site root as plain 200 checks. The check receives no personal data, so
  privacy.html doesn't change. It is still a new account, so Daniel picks
  one.
- **Disk:** a host cron every 15 minutes. If `/` is over 80%, mail Daniel
  through **Resend**, which is already a processor, so there's no new
  vendor. The alternative is a free Healthchecks.io check, which can also
  watch the backup job as a dead-man switch (it alerts if it isn't pinged
  hourly). A full disk stops SQLite writing, so an approval would not be
  recorded.
- **Not included:** no metrics, logs or error tracking shipped anywhere.
  Logs stay on stdout in Coolify (ADR-0018).

**This needs an ADR-0018 amendment.** Its "Uptime monitoring: postponed to
GTM" line is a decision, not a gap. Proposed wording: "An external uptime
check on `/health` and a host disk alert are allowed before GTM; they carry
no request data and are not an observability vendor." Not edited in this PR;
it waits for Daniel's decision.

## 15. DNS cutover (Daniel only)

Records in Cloudflare: `coolify`, `api`, `console`, and the root `quirna.com`.
Today they're proxied to `85.9.193.19`, which doesn't answer.

1. **Before:** the server passes §16 against `--resolve` to `<NEW_IPV4>`
   with `-k`. Note the current record settings for rollback.
2. **`coolify` first:** point it at `<NEW_IPV4>`, **DNS-only (grey
   cloud)**. Wait for Traefik's certificate:

   ```bash
   openssl s_client -connect coolify.quirna.com:443 -servername coolify.quirna.com </dev/null | openssl x509 -noout -issuer -dates
   ```

   Then create the GitHub App (§9).
3. **Apps, DNS-only:** point `api`, `console` and root at `<NEW_IPV4>`,
   DNS-only. Check each certificate the same way.
   - Don't hit Redeploy to retry a stuck certificate. Five failed
     authorizations per hostname per hour locks Let's Encrypt out. Read
     `docker logs coolify-proxy | grep -i acme` first.
   - The origin IP is exposed in this window. The lockdown (§8) and the host
     firewall (§5) are already in place, so keep the window short.
4. **Re-proxy (orange cloud)** all four, with SSL/TLS still **Full
   (strict)**. Then:
   - `curl -sI https://api.quirna.com/health` shows `server: cloudflare` and
     a `cf-ray` header.
   - **Access checks** on `coolify.quirna.com`:
     - `/` redirects to the Access login;
     - GitHub → the App → Advanced → **Redeliver** a webhook, and get 200
       through the GitHub-IP bypass;
     - the ACME path still reaches the origin;
     - the origin directly (`--resolve …:<NEW_IPV4>`) gives 403 on `/login`.
   - Delete the unused `/api` service token and its Access app (ADR-0027 §5).
5. **Then** apply the Cloudflare-only 80/443 rule (§5) and, optionally, the
   OVH edge firewall (§6).
6. **Unchanged:** Slack, Polar, Google and Resend all use the same
   hostnames, so their URLs don't change. Re-confirm them anyway (§16).

**Certificate renewal under the proxy is untested.** The UpCloud
certificates were issued DNS-only on 2026-09-11 and the server died before
the first renewal. If HTTP-01 renewal fails behind the proxy (for example
because of an HTTP→HTTPS redirect on `/.well-known/acme-challenge/`), the
fallback for Full (strict) is a **Cloudflare Origin CA certificate** on
Traefik. That ends the renewal dependency. See Open questions.

**Rollback.** There is no old server to fall back to: it doesn't answer.
"Rollback" therefore means going back to DNS-only to debug the origin
directly, or restoring the noted record settings. Both are outage-equivalent
to today. Never disable the Access apps as a rollback.

## 16. Verification checklist

Run everything after §15. Tick it in `production-launch-todo.md` only when
it actually passes.

- [ ] `curl -s https://api.quirna.com/health` returns `{"ok":true}`.
      `console.` and `quirna.com` return 200, with the Console serving
      `window.QUIRNA_API_URL = "https://api.quirna.com"`.
- [ ] The boot log has `api.signing_key`, with `source: env` and the
      expected `kid`. `database` or `generated` would mean the private key
      lives in SQLite: stop and fix it (§12).
- [ ] `/v1/.well-known/jwks.json` lists `k_2026-09-10` plus the current kid.
- [ ] The Polar 401 probe: an unsigned `POST /v1/billing/polar/webhook`
      returns **401**. 503 means billing isn't configured; 2xx means there's
      no check at all.
- [ ] `scripts/security-scan.sh` passes, **after** its constants are updated
      (below).
- [ ] Backups: a local snapshot from the last hour; an `.age` object in R2
      once §13 is built; one restore drill done.
- [ ] The uptime check and the disk alert have each fired once on purpose
      (stop the check target, or lower the threshold) and reached Daniel.
- [ ] The end-to-end smoke test in `production-launch-todo.md` §9:
  - a fresh org;
  - Register system;
  - an SDK request;
  - a push on a real device;
  - a biometric approve;
  - the webhook lands;
  - Slack (`scripts/slack-prod-verify.sh`);
  - Google sign-in with an external account.

### `scripts/security-scan.sh` once the server exists

It hard-codes the UpCloud addresses (`IPV4`, `IPV6`, `TAILNET_IP`). Update
those three to the real values **in the PR that records the migration in
ADR-0027**. Not before: placeholders would make every check fail or probe
nothing.

Its SSH half also runs root-only commands (`iptables`, `sshd -T`, `docker
exec`) as whoever `ssh quirna` logs in as. With `User ubuntu` they need
`sudo`, either with the remote block wrapped in `sudo -n bash -c '…'`
(passwordless `sudo` for `ubuntu`) or by entering the password interactively.
Same PR.

## Reusable gotchas (from the UpCloud run)

- **Two firewalls in series.** The provider's firewall and the host's are an
  AND, and Docker bypasses `ufw` for published ports (§5).
- **A trial account can block firewall edits.** An SSH tunnel
  (`ssh -L 8000:localhost:8000`) gets your browser past it. It doesn't help
  external callbacks like the GitHub App manifest.
- **Coolify regenerates `coolify.yaml`** on every start. Change the proxy
  only through Dynamic Configurations.
- **Coolify API quirks** (4.3.x):
  - `dockerfile_location` must start with `/`;
  - env vars go one at a time;
  - persistent storage is set through `…/storages`;
  - values are redacted without `read:sensitive`.
- **Bind-mount ownership:** chown to uid 1000 (§10).
- **Let's Encrypt rate limit:** don't use Redeploy as a retry (§15).

## Open questions

1. **The signing key.** Is there a saved copy of the 2026-09-10
   `QUIRNA_SIGNING_PRIVATE_JWK`? (§12, case A or B.)
2. **What to restore.** The 2026-09-18 pre-wipe state (§11), or start empty
   and keep the snapshot only as the record of `k_2026-09-10`?
3. **The Coolify root SSH path.** Is the `Match` block in §3 acceptable, or
   should it be Coolify's non-root user mode?
4. **Uptime vendor.** UptimeRobot, Better Stack or Healthchecks.io? This also
   decides the ADR-0018 amendment.
5. **Certificates behind the proxy.** Stay on Let's Encrypt HTTP-01, or move
   to a Cloudflare Origin CA certificate (§15)?
6. **R2.** Does enabling it need a payment method on the Cloudflare account,
   and is bucket lock wanted?
7. **The name.** Is `quirna-va1` right for the server and the tailnet node?
8. **The OVH edge firewall.** On, or left off? Off is fine, but then delete
   its rules (§6).
