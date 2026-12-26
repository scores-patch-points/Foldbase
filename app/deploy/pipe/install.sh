#!/usr/bin/env bash
# Installs the blind pipe. Run as root on the server, from a folder holding server.mjs, pipe.service, nginx-pipe.conf, unbound-relay.conf and unbound-quiet.conf.
# It adds one service, a name server of its own (unbound, on 127.0.0.1:5335 only) and one nginx site, tests nginx before reloading, and removes the new site again if the test fails.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
command -v node >/dev/null || { echo "node 18+ is needed" >&2; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "node 18+ is needed" >&2; exit 1; }
if ss -ltn | grep -q ':8794 '; then systemctl is-active --quiet pipe || { echo "port 8794 is already used by something else" >&2; exit 1; }; fi
# site names are looked up by unbound here, never by the host's resolver; it keeps no log
command -v unbound >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -yq unbound
install -D -m 0644 "$HERE/unbound-relay.conf" /etc/unbound/unbound.conf.d/foldbase-relay.conf
install -D -m 0644 "$HERE/unbound-quiet.conf" /etc/systemd/system/unbound.service.d/foldbase-quiet.conf
systemctl disable --now unbound-resolvconf 2>/dev/null || true   # the host's own look-ups stay as they were
unbound-checkconf >/dev/null || { echo "unbound refused its setting: /etc/unbound/unbound.conf.d/foldbase-relay.conf" >&2; exit 1; }
systemctl daemon-reload && systemctl enable --now unbound && systemctl restart unbound
install -D -m 0644 "$HERE/server.mjs" /opt/pipe/server.mjs
install -m 0644 "$HERE/pipe.service" /etc/systemd/system/pipe.service
systemctl daemon-reload && systemctl enable --now pipe && systemctl restart pipe
sleep 1; curl -fsS http://127.0.0.1:8794/health >/dev/null || { echo "the pipe did not start: journalctl -u pipe" >&2; exit 1; }
SITE=/etc/nginx/sites-available/pipe
[ -f "$SITE" ] || install -m 0644 "$HERE/nginx-pipe.conf" "$SITE"
ln -sf "$SITE" /etc/nginx/sites-enabled/pipe
if ! nginx -t; then rm -f /etc/nginx/sites-enabled/pipe; echo "nginx refused the new site; it was removed and nothing was reloaded" >&2; exit 1; fi
systemctl reload nginx
echo "installed. Next, for HTTPS:  certbot --nginx -d pipe.hyphae.social"
