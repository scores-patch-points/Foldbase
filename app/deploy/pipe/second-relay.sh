#!/usr/bin/env bash
# Sets up a second relay on a small server of its own (SECOND-RELAY.md). It asks for no password or key.
#   sudo bash second-relay.sh relay.example.org     set it up; the same again brings it up to date
#   sudo bash second-relay.sh check                 is it working?
#   sudo bash second-relay.sh remove                stop it and take it away
# It looks first and changes nothing where a web server is already set up.
set -euo pipefail
R="${RELAY_ROOT:-}"   # for its test only: a folder in place of /
FROM="${RELAY_FROM:-https://foldbase.org}"
DIR="$R/opt/foldbase-relay"; WEB="$R/etc/caddy/Caddyfile"; UNIT="$R/etc/systemd/system/foldbase-relay.service"
MARK='# foldbase relay: written by second-relay.sh'
stop() { echo "$*" >&2; exit 1; }
ours() { [ -f "$WEB" ] && [ "$(head -n 1 "$WEB")" = "$MARK" ]; }
health() { [ "$(curl -fsS --max-time 10 "https://$1/health" 2>/dev/null || true)" = ok ]; }
check() {
  systemctl is-active --quiet foldbase-relay || stop "The relay is not running."
  health "$1" || stop "https://$1/health does not answer. Does $1 point to this server, and are ports 80 and 443 open at the company you rent it from?"
  # asked for a site by somebody who is not a listed relay, it must refuse
  code="$(curl -s --http1.1 --max-time 10 -o /dev/null -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==' -H 'Origin: https://foldbase.org' "https://$1/pipe/example.com:443" || true)"
  [ "$code" = 403 ] || stop "It should refuse a stranger who asks for a site (403), and answered $code. Stop it, and tell us."
  echo "It works: https://$1/health"
}

[ "$(id -u)" = 0 ] || stop "Put sudo in front."
case "${1:-}" in
  check) [ -f "$DIR/name" ] || stop "No relay is set up here."; check "$(cat "$DIR/name")"; exit ;;
  remove)
    ours || [ -d "$DIR" ] || stop "No relay is set up here."
    systemctl disable --now foldbase-relay 2>/dev/null || true
    if ours; then systemctl disable --now caddy 2>/dev/null || true; rm -f "$WEB"; fi
    rm -rf "$DIR" "$UNIT"; systemctl daemon-reload
    echo "Removed. The programs caddy and nodejs are still there: sudo apt-get remove caddy nodejs"; exit ;;
esac

NAME="$(printf %s "${1:-}" | tr '[:upper:]' '[:lower:]')"
[[ "$NAME" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] || stop "Say its name: sudo bash second-relay.sh relay.example.org"
command -v apt-get >/dev/null && command -v systemctl >/dev/null || stop "This needs Debian 12 or later, or Ubuntu 24.04 or later."
if ! ours; then
  for f in "$WEB" "$R/etc/nginx" "$R/etc/apache2"; do [ ! -e "$f" ] || stop "A web server is already set up here ($f). Nothing was changed. Use a server with nothing else on it."; done
  if ss -ltnH | awk '{print $4}' | grep -Eq ':(80|443|8794)$'; then stop "Something here already uses port 80, 443 or 8794. Nothing was changed. Use a server with nothing else on it."; fi
fi
getent ahostsv4 "$NAME" >/dev/null || stop "$NAME does not lead anywhere yet. Point it (an A record) to this server, wait some minutes, and try again. Nothing was changed."

NEW="$(mktemp -d)"; trap 'rm -rf "$NEW"' EXIT
curl -fsS "$FROM/pipe/server.mjs" -o "$NEW/server.mjs" && curl -fsS "$FROM/relays.mjs" -o "$NEW/relays.mjs" || stop "The relay program could not be fetched. Nothing was changed."

# our own web server setting first, so that the web server never runs with another; it writes no log at all
mkdir -p "$(dirname "$WEB")" "$DIR" "$(dirname "$UNIT")"
cat > "$WEB" <<END
$MARK
{
	admin off
	log default {
		output discard
	}
}
$NAME {
	handle_path /pipe/* {
		reverse_proxy 127.0.0.1:8794 {
			header_up X-Real-IP {remote_host}
		}
	}
	handle {
		reverse_proxy 127.0.0.1:8794
	}
}
END
export DEBIAN_FRONTEND=noninteractive
apt-get update -q && apt-get install -yq -o Dpkg::Options::=--force-confold caddy nodejs
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || stop "This server's Node is too old. Use Debian 12 or later, or Ubuntu 24.04 or later."
caddy validate --adapter caddyfile --config "$WEB" >/dev/null 2>&1 || stop "The web server does not accept its setting. Tell us; remove it with: sudo bash second-relay.sh remove"

cp "$NEW/server.mjs" "$NEW/relays.mjs" "$DIR/"; echo "$NAME" > "$DIR/name"; chmod 0755 "$DIR"; chmod 0644 "$DIR"/*
cat > "$UNIT" <<END
[Unit]
Description=Foldbase relay
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
ExecStart=/usr/bin/env node /opt/foldbase-relay/server.mjs --port 8794 --relays /opt/foldbase-relay/relays.mjs --me $NAME --origin https://foldbase.org --origin https://appassets.androidplatform.net
Restart=always
RestartSec=2
MemoryMax=256M
TasksMax=32
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
StandardOutput=null
StandardError=null

[Install]
WantedBy=multi-user.target
END
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then ufw allow 80,443/tcp >/dev/null; fi
systemctl daemon-reload; systemctl enable foldbase-relay caddy; systemctl restart foldbase-relay caddy
echo "Waiting for its certificate..."; for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do health "$NAME" && break; sleep 5; done
check "$NAME"
echo "Now tell us its address, wss://$NAME/pipe/, and the name to show for who runs it."
