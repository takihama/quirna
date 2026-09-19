#!/bin/bash
#
# Security scan of the production VPS, run from the Mac. See ADR-0027.
#
# Checks, from the outside, everything ADR-0027 says is true: which ports
# answer on the internet, that the Coolify panel returns 403 even when you
# skip Cloudflare, that the GitHub webhook still gets through, and that the
# panel works over Tailscale. It then SSHes in to check the host side.
#
# Every rule in the ADR should have a check here. When the ADR gains one,
# this script gains one in the same PR.
#
#   scripts/security-scan.sh             # everything
#   scripts/security-scan.sh --no-ssh    # outside-in checks only
#
# Needs: macOS `nc` (for -G), curl, the `quirna` SSH alias, and the Mac
# connected to Tailscale. Exits 1 if any check FAILs.

set -uo pipefail

IPV4=85.9.193.19
IPV6=2605:7380:8000:1000:a031:b0ff:fe87:5a1b
TAILNET_IP=100.95.25.81
PANEL_HOST=coolify.quirna.com
PANEL_PORTS=(8000 6001 6002 8080)

failures=0
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; failures=$((failures + 1)); }
warn() { printf '  \033[33mWARN\033[0m  %s\n' "$1"; }
skip() { printf '  \033[90mSKIP\033[0m  %s\n' "$1"; }

expect_closed() { # family ip port
	if nc "-$1" -z -G 4 "$2" "$3" 2>/dev/null; then
		fail "IPv$1 port $3 answers from the internet"
	else
		pass "IPv$1 port $3 closed"
	fi
}

# Hits the origin directly, skipping Cloudflare, the way an attacker who
# knows the IP would.
origin_status() { # method path
	# --path-as-is keeps curl from collapsing /webhooks/../login into /login
	# before sending it, which would stop the traversal check testing anything.
	curl -sk --path-as-is -o /dev/null -m 10 -w '%{http_code}' -X "$1" \
		--resolve "$PANEL_HOST:443:$IPV4" "https://$PANEL_HOST$2"
}

expect_status() { # want method path label
	local got
	got=$(origin_status "$2" "$3")
	if [ "$got" = "$1" ]; then pass "$4 → $got"; else fail "$4 → $got (expected $1)"; fi
}

echo "== Internet → panel ports (ADR-0027 §2)"
for port in "${PANEL_PORTS[@]}"; do expect_closed 4 "$IPV4" "$port"; done
if curl -6 -s -m 5 -o /dev/null https://ipv6.google.com 2>/dev/null; then
	for port in "${PANEL_PORTS[@]}"; do expect_closed 6 "$IPV6" "$port"; done
else
	skip "IPv6 ports (this network has no IPv6)"
fi

echo "== Internet → coolify.quirna.com, skipping Cloudflare (ADR-0027 §1)"
expect_status 403 GET /login "panel /login"
expect_status 403 GET / "panel /"
expect_status 403 GET /api/v1/version "Coolify API"
expect_status 403 GET /app/x "realtime /app"
expect_status 403 GET /terminal/ws "terminal /terminal/ws"
expect_status 403 GET /webhooks/../login "traversal /webhooks/../login"
expect_status 200 POST /webhooks/source/github/events "GitHub webhook (must stay open)"

echo "== Internet → Polar webhook (ADR-0027 §3)"
# Unsigned on purpose: 401 means the secret is loaded and checked. 503 means
# billing is off (no secret in the container); 2xx would mean no check at all.
got=$(curl -s -o /dev/null -m 10 -w '%{http_code}' -X POST -d '{}' https://api.quirna.com/v1/billing/polar/webhook)
case "$got" in
	401) pass "unsigned Polar webhook → 401" ;;
	503) warn "Polar webhook → 503: billing not configured in prod" ;;
	*) fail "unsigned Polar webhook → $got (expected 401)" ;;
esac

echo "== Tailnet → panel (ADR-0027 §1)"
if nc -z -G 4 "$TAILNET_IP" 8000 2>/dev/null; then
	got=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://$TAILNET_IP:8000/login")
	if [ "$got" = 200 ]; then pass "panel over Tailscale → 200"; else fail "panel over Tailscale → $got"; fi
else
	warn "tailnet unreachable: is Tailscale up on this Mac? (tailscale up)"
fi

if [ "${1:-}" = "--no-ssh" ]; then
	echo
	[ "$failures" -eq 0 ] && echo "OK" || echo "$failures check(s) failed"
	exit $((failures > 0))
fi

echo "== Host (over SSH)"
# One SSH round trip. Each line comes back as "key value", the same shape
# the checks below read.
host=$(ssh -o ConnectTimeout=15 quirna '
	for ipt in iptables ip6tables; do
		$ipt -C DOCKER-USER -j QUIRNA-DOCKER 2>/dev/null && echo "$ipt-chain yes" || echo "$ipt-chain no"
	done
	echo "fw-unit $(systemctl is-active quirna-firewall.service 2>/dev/null)"
	ls /data/coolify/proxy/dynamic/ | grep -q "^coolify-lockdown" && echo "lockdown yes" || echo "lockdown no"
	echo "sshd-password $(sshd -T 2>/dev/null | awk "/^passwordauthentication /{print \$2}")"
	echo "sshd-root $(sshd -T 2>/dev/null | awk "/^permitrootlogin /{print \$2}")"
	[ -e /var/run/reboot-required ] && echo "reboot yes" || echo "reboot no"
	echo "tokens $(docker exec coolify-db psql -U coolify -d coolify -Atc "select count(*) from personal_access_tokens")"
	echo "no2fa $(docker exec coolify-db psql -U coolify -d coolify -Atc "select count(*) from users where two_factor_confirmed_at is null")"
	# Only Self: the peers (Mac, phone) carry their own KeyExpiry.
	echo "ts-expiry $(tailscale status --json 2>/dev/null | python3 -c "import json,sys; print(\"set\" if json.load(sys.stdin)[\"Self\"].get(\"KeyExpiry\") else \"off\")")"
' 2>/dev/null) || { fail "could not SSH in (ssh quirna)"; host=""; }

val() { echo "$host" | awk -v k="$1" '$1 == k { print $2 }'; }

for ipt in iptables ip6tables; do
	[ "$(val "$ipt-chain")" = yes ] && pass "$ipt: DOCKER-USER → QUIRNA-DOCKER" || fail "$ipt: QUIRNA-DOCKER not hooked into DOCKER-USER"
done
[ "$(val fw-unit)" = active ] && pass "quirna-firewall.service active" || fail "quirna-firewall.service is '$(val fw-unit)'"
[ "$(val lockdown)" = yes ] && pass "coolify-lockdown dynamic config present" || fail "coolify-lockdown dynamic config missing"
[ "$(val sshd-password)" = no ] && pass "SSH: password login disabled" || fail "SSH: password login is '$(val sshd-password)'"
[ "$(val sshd-root)" = no ] && pass "SSH: root login disabled" || warn "SSH: root login is '$(val sshd-root)' (open item, ADR-0027 §5)"
[ "$(val reboot)" = no ] && pass "no reboot pending" || warn "reboot pending (/var/run/reboot-required)"
[ "$(val tokens)" = 0 ] && pass "Coolify API tokens: 0" || warn "Coolify API tokens: $(val tokens), each must be listed in ADR-0027 §3"
[ "$(val no2fa)" = 0 ] && pass "every Coolify user has 2FA" || fail "$(val no2fa) Coolify user(s) without 2FA"
[ "$(val ts-expiry)" = off ] && pass "Tailscale key expiry disabled on the VPS" || fail "Tailscale key expiry is set: the VPS will drop off the tailnet"

echo
[ "$failures" -eq 0 ] && echo "OK" || echo "$failures check(s) failed"
exit $((failures > 0))
