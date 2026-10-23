#!/bin/bash
#
# Drops internet traffic to the ports Coolify publishes for its own panel.
# See ADR-0027 §2.
#
# Coolify publishes 8000 (panel), 6001/6002 (realtime and terminal) and 8080
# (Traefik) on 0.0.0.0 and [::]. The panel is meant to be reached only over
# Tailscale, and until now the only thing keeping these ports off the
# internet was the UpCloud cloud firewall. That is one layer, it lives
# outside the repo, and ZUR-40 is going to edit it.
#
# `ufw` cannot do this job. Docker writes its DNAT and FORWARD rules ahead of
# ufw's, so `ufw deny 8000` has no effect on a published port. The one chain
# Docker promises to evaluate first and never flush is DOCKER-USER. This
# script hangs its own chain (QUIRNA-DOCKER) off DOCKER-USER, so re-running
# it replaces the rules instead of stacking duplicates.
#
# By the time a packet reaches DOCKER-USER it has already been DNATed to the
# container's port (8000 -> 8080 inside coolify), so `--dport` would match
# the wrong number. `--ctorigdstport` matches the port the client dialled.
#
# Only traffic that arrives on eth+ is dropped: eth0 (public IPv4), eth1
# (UpCloud private network) and eth2 (public IPv6). tailscale0 and the
# Docker bridges are left alone, which is what keeps the panel reachable
# over the tailnet. 80 and 443 (the apps) are not touched.
#
# Install (as root on the VPS). This is a systemd unit rather than a cron
# job because the rules live in memory and are gone after a reboot:
#   install -m 755 host-firewall.sh /usr/local/sbin/quirna-firewall.sh
#   install -m 644 quirna-firewall.service /etc/systemd/system/
#   systemctl daemon-reload && systemctl enable --now quirna-firewall.service
#
# Inspect:  quirna-firewall.sh status
# Rollback: iptables -D DOCKER-USER -j QUIRNA-DOCKER
#           ip6tables -D DOCKER-USER -j QUIRNA-DOCKER
#           systemctl disable --now quirna-firewall.service

set -euo pipefail

CHAIN=QUIRNA-DOCKER
# eth+ matches UpCloud's names. Other providers name the public NIC
# differently (Ubuntu 24.04 on OVH: usually ens3), and a pattern that matches
# nothing drops nothing while looking installed. Override it in
# /etc/default/quirna-firewall (loaded by the unit), e.g.
# QUIRNA_PUBLIC_IFACES=ens+ — check with `ip -br link`.
PUBLIC_IFACES="${QUIRNA_PUBLIC_IFACES:-eth+}"
PORTS=(8000 6001 6002 8080)

apply() {
	local ipt=$1
	# Docker creates DOCKER-USER on start and never flushes it. Creating it
	# here too only matters if the unit is started by hand before Docker.
	$ipt -N DOCKER-USER 2>/dev/null || true
	$ipt -N "$CHAIN" 2>/dev/null || true
	$ipt -F "$CHAIN"
	for port in "${PORTS[@]}"; do
		$ipt -A "$CHAIN" -i "$PUBLIC_IFACES" -p tcp \
			-m conntrack --ctproto tcp --ctorigdstport "$port" -j DROP
	done
	$ipt -A "$CHAIN" -j RETURN
	$ipt -C DOCKER-USER -j "$CHAIN" 2>/dev/null || $ipt -I DOCKER-USER 1 -j "$CHAIN"
}

status() {
	local ipt=$1
	echo "== $ipt"
	$ipt -S DOCKER-USER
	$ipt -L "$CHAIN" -v -n --line-numbers
}

case "${1:-apply}" in
apply)
	apply iptables
	apply ip6tables
	echo "quirna-firewall: ${PORTS[*]} dropped on $PUBLIC_IFACES (IPv4 + IPv6)"
	;;
status)
	status iptables
	status ip6tables
	;;
*)
	echo "usage: $0 [apply|status]" >&2
	exit 2
	;;
esac
