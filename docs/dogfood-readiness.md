# Dogfood readiness checklist

What must be true, in order, once the Coolify apps are back up and before
Daniel dogfoods Quirna or records the [60-second demo](demo-60s.md). Each step
depends on the ones above it. No secrets live here.

Owners: **DevSecOps** (Coolify, DNS, env), **Tech** (product code),
**Daniel** (mints, uploads, merges, publishes).

> Some linked runbooks land with open PRs (#147, #149, #150). If a link 404s,
> that PR is not merged yet.

## 1. Apps respond (DevSecOps)

- [ ] `curl -fsS https://api.quirna.com/health` → 200
- [ ] `https://console.quirna.com` loads the sign-in page (200, not 503)
- [ ] `https://quirna.com` loads the Site (200, not 503)
- [ ] `curl -fsS https://api.quirna.com/v1/.well-known/jwks.json` → 200 with a `keys` array

## 2. Signing key (Daniel / DevSecOps)

- [ ] New signing kid minted and its private JWK set in Coolify env — see
      [mint-signing-kid.md](mint-signing-kid.md)
- [ ] JWKS lists **both** the new kid and the historical Sep-18 public key
      (old Records must still verify)
- [ ] A fresh Record verifies against the new kid

## 3. System, webhook, Policy (Daniel, in Console)

- [ ] Fresh org signed up on the real domain; approver enrolled
- [ ] System registered (Console → Users → Systems → **Register system**);
      key copied once into the demo example's `.env` as `QUIRNA_API_KEY`
- [ ] Tunnel `PUBLIC_URL/webhooks/quirna` allowlisted in Console → Webhooks
- [ ] Default Policy, or a Kind Policy for `agent.payment` with "1 of
      Founders" (see [demo-60s.md](demo-60s.md) → Polish)

## 4. Phone & push (Daniel, Tech supports)

- [ ] Standalone Android EAS build of `com.quirna.app` installed (not Expo Go)
- [ ] Approver re-enrolled on that build against prod; test push arrives —
      see [android-fcm-demo.md](android-fcm-demo.md)

## 5. Slack (Daniel)

- [ ] App icon uploaded in Slack Basic Information — see
      [slack-app-icon.md](slack-app-icon.md)
- [ ] Slack approval flow works against the prod Slack app

## 6. MCP 0.1.3 (Daniel, only after §1–§2 pass)

- [ ] Publish to npm only once the API is healthy — see
      [mcp-publish-0.1.3.md](mcp-publish-0.1.3.md)

## 7. Dry run, then record

- [ ] One full dry run of the demo script (warms signing-key fetch and
      settlement); webhook lands, Record shows in Console
- [ ] Recording-day items in [demo-60s.md](demo-60s.md) (faucet wallet, Dark
      mode, Do Not Disturb)

After dogfood, the full prod smoke test is
[production-launch-todo.md §9](production-launch-todo.md#9-pre-divulgación-smoke-test-do-this-last-end-to-end-against-prod).
