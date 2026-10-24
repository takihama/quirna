# Mint a new signing kid (OVH restore / key loss)

Procedure for when the **private** half of the platform signing key is gone
but historical Decision / export signatures must keep verifying.

**Status (2026-10-24):** UpCloud is gone. There is **no saved copy** of
`QUIRNA_SIGNING_PRIVATE_JWK` for `k_2026-09-10`. On OVH restore, mint a
**new** kid for active signing; keep the Sep-18 **public** half of
`k_2026-09-10` in JWKS forever (ADR-0014, ADR-0016). JWKS must list **both**
kids.

Who does what:

| Step | Owner |
|---|---|
| Mint private JWK + set Coolify env | Daniel / DevSecOps |
| Restore Sep-18 snapshot (brings `platform_keys`) **or** inject historical public | DevSecOps |
| Verify JWKS + a signed Decision | DevSecOps / Tech |
| Code / docs in this repo | Tech (this PR) |

Tech does **not** set Coolify secrets, touch DNS, or deploy.

Related: `docs/vps-setup-playbook.md` §12, `docs/backup-runbook.md` (signing
key), ADR-0014 / ADR-0016 / ADR-0027.

---

## What not to do

- **Do not reuse `k_2026-09-10`** for the new private key. `INSERT` under the
  same kid would either be ignored (keeping the old public) or, if the row
  were replaced, **shadow** the old public in JWKS and break every historical
  signature.
- **Do not delete** the old public from `platform_keys` or from JWKS.
- **Do not** invent a private for `k_2026-09-10`. It is gone; nothing new is
  signed under that kid.
- **Do not** let production boot without `QUIRNA_SIGNING_PRIVATE_JWK` — the
  API would mint into SQLite (`source: generated`) and a lost disk would make
  new Decisions unverifiable. Boot refuses this in `NODE_ENV=production`.
- **Do not** commit a private JWK to the repo, a ticket, chat, or a PR.

---

## 1. Mint a new Ed25519 key (Mac)

From a clean checkout (private stays in the terminal / clipboard only):

```bash
bun run scripts/mint-signing-kid.ts
```

That prints:

- `QUIRNA_SIGNING_KID=k_YYYY-MM-DD` (UTC date of the mint)
- `QUIRNA_SIGNING_PRIVATE_JWK={...}` (one line, includes `d`)
- the public half (safe to keep)

**Same day:** paste the private into the password manager (1Password /
Bitwarden), labelled with the kid and “quirna-api Coolify”. Do not leave it
only in a shell scrollback.

Equivalent one-liner (if you prefer not to run the script):

```bash
bun -e 'const { generateKeyPairSync } = require("node:crypto");
const { privateKey } = generateKeyPairSync("ed25519");
console.log(JSON.stringify(privateKey.export({ format: "jwk" })))'
```

Then choose `QUIRNA_SIGNING_KID=k_<UTC-date-of-mint>` yourself.

---

## 2. Set Coolify env on `quirna-api`

In Coolify → `quirna-api` → Environment:

| Variable | Value |
|---|---|
| `QUIRNA_SIGNING_PRIVATE_JWK` | the private JWK JSON (single line) |
| `QUIRNA_SIGNING_KID` | `k_YYYY-MM-DD` from the mint — **never** `env`, never `k_2026-09-10` |

Optional belt-and-suspenders (only if the Sep-18 snapshot is **not** restored
into `platform_keys`, or you want an explicit inject):

| Variable | Value |
|---|---|
| `QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS` | JSON **array** of public-only JWKs |

Example shape (real Sep-18 public half — this was served at JWKS; it is not a
secret). Prefer the fixture file in-repo:

```bash
# Build the env value from the committed public fixture:
python3 -c 'import json; p=json.load(open("docs/fixtures/platform-key-k_2026-09-10.public.jwk.json")); print(json.dumps([p]))'
```

Or extract every public half from the Mac snapshot:

```bash
bun run scripts/extract-signing-publics.ts \
  ~/quirna-backups/quirna-prod-2026-09-18.sqlite --json-array
```

Put that array string in `QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS`. The API
rejects any entry that still carries private field `d`.

Coolify does not reload env in place — **redeploy** `quirna-api` after saving.

---

## 3. Retain `k_2026-09-10` in JWKS

**Preferred:** restore the 2026-09-18 snapshot per `docs/vps-setup-playbook.md`
§11. That snapshot’s `platform_keys` row for `k_2026-09-10` has an **empty**
`private_jwk` and the correct public half. Rows are never deleted; JWKS keeps
publishing it next to the new kid forever.

**Fallback:** set `QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS` as above (uses
`docs/fixtures/platform-key-k_2026-09-10.public.jwk.json` or the extract
script). The API `INSERT OR IGNORE`s each public into `platform_keys` with an
empty private. If a kid already exists with a **different** `x`, boot fails
closed (no shadowing).

---

## 4. Verify

After redeploy (and restore or historical inject):

1. **Boot log** must show something like:
   ```json
   {"event":"api.signing_key","kid":"k_YYYY-MM-DD","source":"env"}
   ```
   `source` must be `env`, not `database` or `generated`. The kid must be the
   **new** one.

2. **JWKS lists both kids:**
   ```bash
   curl -sS https://api.quirna.com/v1/.well-known/jwks.json | jq '.keys[].kid'
   ```
   Expect `k_2026-09-10` **and** the new `k_YYYY-MM-DD`. If only the new kid
   appears, stop: restore/inject did not take, or the new key reused the old
   kid.

3. **Sign something new** (dogfood Decision or webhook) and confirm its `kid`
   is the new one and it verifies against JWKS (SDK `verifyCallback` /
   `verifyExport`, or the WebCrypto snippet in `docs/evidence-export.md`).

4. **Historical check (optional):** a Decision or export signed under
   `k_2026-09-10` before the outage still verifies against the public half in
   JWKS. You cannot create a new signature under that kid — that is expected.

---

## 5. After mint — record in ADR-0027

Update ADR-0027 §3 (credentials) **in the same day** with:

- the new `kid` and mint date
- where the private copy lives (password manager item name — **not** the value)
- that `k_2026-09-10` remains public-only in JWKS

Do not put the private JWK in the ADR.

---

## Code behaviour (for reviewers)

| Concern | Behaviour |
|---|---|
| Active signing | Only `QUIRNA_SIGNING_PRIVATE_JWK` / its kid (`source: env`) |
| JWKS | Current public + every `platform_keys` row (including empty `private_jwk`) + optional historical env inject |
| Production boot | Refuses missing private JWK or kid `env` / unset (`boot-guard.ts`) |
| Kid reuse with different `x` | Throws at load — no silent shadowing |
| Historical env with `d` | Throws — inject path is public-only |
| Dev / test without env | May still mint into SQLite (`source: generated`) — never production |

Implementation: `apps/api/src/keys.ts`, `apps/api/src/boot-guard.ts`,
`scripts/mint-signing-kid.ts`, `scripts/extract-signing-publics.ts`,
`docs/fixtures/platform-key-k_2026-09-10.public.jwk.json`.
