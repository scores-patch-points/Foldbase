#!/usr/bin/env bash
# Sets up a second relay on a small server of its own (SECOND-RELAY.md). It asks for no password or key.
#   sudo bash second-relay.sh relay.example.org     set it up; the same again brings the program and the list up to date
#   sudo bash second-relay.sh list                  fetch the list of relays, and no program
#   sudo bash second-relay.sh check                 is it working?
#   sudo bash second-relay.sh remove                stop it and take it away
# It looks first and changes nothing where a web server is already set up.
set -euo pipefail
R="${RELAY_ROOT:-}"   # for its test only: a folder in place of /
FROM="${RELAY_FROM:-https://foldbase.org}"
DIR="$R/opt/foldbase-relay"; WEB="$R/etc/caddy/Caddyfile"; UNIT="$R/etc/systemd/system/foldbase-relay.service"
NAMES="$R/etc/unbound/unbound.conf.d/foldbase-relay.conf"; QUIET="$R/etc/systemd/system/unbound.service.d/foldbase-quiet.conf"   # a name server of the relay's own: no company's resolver is told every site
MARK='# foldbase relay: written by second-relay.sh'
stop() { echo "$*" >&2; exit 1; }
ours() { [ -f "$WEB" ] && [ "$(head -n 1 "$WEB")" = "$MARK" ]; }
health() { [ "$(curl -fsS --max-time 10 "https://$1/health" 2>/dev/null || true)" = ok ]; }
addresses() { getent ahostsv4 "$1" | awk '{print $1}' | sort -u || true; }
# starts it for a moment, where nobody can reach it, and says what is wrong if it will not run
try() { node "$1/server.mjs" --try --relays "$2" --me "$3" --resolver 127.0.0.1:5335 2>&1 || return 1; }
# does the name lead to this server? The other relays know this one by the address its name leads to
leads() {
  local to out; to="$(addresses "$1" | grep -v '^127\.' || true)"; out="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"   # asks this server's own table; nothing is sent
  if [ -z "$to" ] || [ -z "$out" ] || [[ "$out" =~ ^(10|127|192\.168|169\.254|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\. ]]; then echo "Not checked: whether $1 leads to the address this server goes out from. Tell us, and we try it from outside."; return; fi
  [ "$to" = "$out" ] || stop "$1 leads to ${to//$'\n'/, }, but this server goes out from $out. The name needs one A record, to $out, with any proxy off."
}
# its answer to somebody at an address of their own choosing who asks it for a site
code() { curl -s --http1.1 --max-time 10 -o /dev/null -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==' -H 'Origin: https://foldbase.org' -H "X-Real-IP: $2" "$1" || true; }
check() {
  local said host ip path got
  if ! systemctl is-active --quiet foldbase-relay; then said="$(try "$DIR" "$DIR/relays.mjs" "$1" | grep -E 'Error|not in the list' | head -n 3 || true)"; stop "The relay is not running. $said"; fi
  health "$1" || stop "https://$1/health does not answer. Does $1 point to this server, and are ports 80 and 443 open at the company you rent it from?"
  leads "$1"
  # asked for a site by somebody who is not a listed relay, it must refuse, also where they say they are one, and on every way in
  for host in $(sed -n "s|.*at: 'wss://\([a-z0-9.-]*\)/.*|\1|p" "$DIR/relays.mjs"); do
    [ "$host" != "$1" ] || continue
    for ip in $(addresses "$host"); do for path in /pipe/example.com:443 /example.com:443; do
      got="$(code "https://$1$path" "$ip")"; [ "$got" = 403 ] || [ "$got" = 404 ] || stop "It should refuse a stranger who asks for a site, and answered $got. Stop it (sudo systemctl stop foldbase-relay), and tell us."
    done; done
  done
  grep -q "'wss://$1/pipe/'" "$DIR/relays.mjs" || echo "It is not in the list yet, so nobody can use it."
  echo "It works: https://$1/health"
}

[ "$(id -u)" = 0 ] || stop "Put sudo in front."
LIST='export const RELAYS = ['
entries() { awk -v a="$LIST" '$0==a{on=1;next} on&&$0=="];"{exit} on' "$1"; }
case "${1:-}" in
  list)
    [ -f "$DIR/name" ] || stop "No relay is set up here."
    NEW="$(mktemp -d)"; trap 'rm -rf "$NEW"' EXIT
    curl -fsS "$FROM/relays.mjs" -o "$NEW/fetched" || stop "The list could not be fetched. Nothing was changed."
    # only its lines are taken, and only where each has the shape of an entry: no code comes with them
    entries "$NEW/fetched" > "$NEW/entries"; [ -s "$NEW/entries" ] || stop "What was fetched holds no list. Nothing was changed."
    if grep -Evq "^  \{ at: 'wss://[a-z0-9.-]+/pipe/', by: '[^'\\]{1,80}'(, only: 'first')?(, soon: true)? \},$" "$NEW/entries"; then stop "The fetched list has a line that is not an entry. Nothing was changed. Tell us."; fi
    entries "$DIR/relays.mjs" > "$NEW/before"
    if cmp -s "$NEW/before" "$NEW/entries"; then echo "The list is the same."; exit; fi
    awk -v a="$LIST" -v f="$NEW/entries" '$0==a{print;while((getline l < f)>0)print l;skip=1;next} skip&&$0=="];"{skip=0} !skip' "$DIR/relays.mjs" > "$NEW/relays.mjs"
    try "$DIR" "$NEW/relays.mjs" "$(cat "$DIR/name")" >/dev/null || stop "The relay does not start with the new list. Nothing was changed. Tell us."
    echo "What changes (- goes, + comes):"; diff "$NEW/before" "$NEW/entries" | sed -n 's/^< /- /p;s/^> /+ /p' || true
    cp "$NEW/relays.mjs" "$DIR/relays.mjs"; chmod 0644 "$DIR/relays.mjs"; systemctl restart foldbase-relay; sleep 2; check "$(cat "$DIR/name")"; exit ;;
  check) [ -f "$DIR/name" ] || stop "No relay is set up here."; check "$(cat "$DIR/name")"; exit ;;
  remove)
    ours || [ -d "$DIR" ] || stop "No relay is set up here."
    systemctl disable --now foldbase-relay 2>/dev/null || true
    if ours; then systemctl disable --now caddy 2>/dev/null || true; rm -f "$WEB"; fi
    if [ -f "$NAMES" ]; then rm -f "$NAMES" "$QUIET"; rmdir "$(dirname "$QUIET")" 2>/dev/null || true; systemctl disable --now unbound 2>/dev/null || true; fi
    if [ -f "$DIR/ufw" ]; then ufw delete allow 80,443/tcp >/dev/null || echo "The firewall still lets ports 80 and 443 in: sudo ufw delete allow 80,443/tcp"; fi
    rm -rf "$DIR" "$UNIT"; systemctl daemon-reload
    echo "Removed. Still there:"
    echo "- the programs: sudo apt-get remove caddy nodejs unbound"
    echo "- the name's certificate and its key: sudo rm -r /var/lib/caddy"; exit ;;
esac

NAME="$(printf %s "${1:-}" | tr '[:upper:]' '[:lower:]')"
[[ "$NAME" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] || stop "Say its name: sudo bash second-relay.sh relay.example.org"
command -v apt-get >/dev/null && command -v systemctl >/dev/null || stop "This needs Debian 12 or later, or Ubuntu 24.04 or later."
if ! ours; then
  for f in "$WEB" "$R/etc/nginx" "$R/etc/apache2"; do [ ! -e "$f" ] || stop "A web server is already set up here ($f). Nothing was changed. Use a server with nothing else on it."; done
  if ss -ltnH | awk '{print $4}' | grep -Eq ':(80|443|8794)$'; then stop "Something here already uses port 80, 443 or 8794. Nothing was changed. Use a server with nothing else on it."; fi
fi
getent ahostsv4 "$NAME" >/dev/null || stop "$NAME does not lead anywhere yet. Point it (an A record) to this server, wait some minutes, and try again. Nothing was changed."
leads "$NAME"

NEW="$(mktemp -d)"; trap 'rm -rf "$NEW"' EXIT
curl -fsS "$FROM/pipe/server.mjs" -o "$NEW/server.mjs" && curl -fsS "$FROM/relays.mjs" -o "$NEW/relays.mjs" || stop "The relay program could not be fetched. Nothing was changed."

# our own web server setting first, so that the web server never runs with another; it writes no log at all, and not the requests it could not pass on either (they name the person and the site)
mkdir -p "$(dirname "$WEB")" "$DIR" "$(dirname "$UNIT")" "$(dirname "$NAMES")" "$(dirname "$QUIET")"
cat > "$WEB" <<END
$MARK
{
	admin off
	log default {
		output discard
		exclude http.log.error
	}
}
$NAME {
	handle_path /pipe/* {
		reverse_proxy 127.0.0.1:8794 {
			header_up X-Real-IP {remote_host}
		}
	}
	handle /health {
		reverse_proxy 127.0.0.1:8794 {
			header_up X-Real-IP {remote_host}
		}
	}
	handle {
		respond 404
	}
}
END
cat > "$NAMES" <<END
# Written by second-relay.sh. The relay's own name server, on this server only (--resolver 127.0.0.1:5335). It asks the root and each site's own name servers itself:
# those still see this server's address and the names asked of them. No log; a name stays in memory at most 5 minutes.
server:
	interface: 127.0.0.1
	port: 5335
	access-control: 127.0.0.0/8 allow
	verbosity: 0
	log-queries: no
	log-replies: no
	log-servfail: no
	log-local-actions: no
	use-syslog: no
	qname-minimisation: yes
	hide-identity: yes
	hide-version: yes
	cache-max-ttl: 300
	cache-max-negative-ttl: 60
	infra-host-ttl: 300
	prefetch: no
END
printf '[Service]\nStandardOutput=null\nStandardError=null\nMemorySwapMax=0\nLimitCORE=0\n' > "$QUIET"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q || stop "The list of programs could not be fetched. Try again in some minutes."
apt-get install -yq -o Dpkg::Options::=--force-confold caddy nodejs unbound || stop "The programs could not be installed. Try again in some minutes."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || stop "This server's Node is too old. Use Debian 12 or later, or Ubuntu 24.04 or later."
caddy validate --adapter caddyfile --config "$WEB" >/dev/null 2>&1 || stop "The web server does not accept its setting. Tell us; remove it with: sudo bash second-relay.sh remove"
unbound-checkconf >/dev/null 2>&1 || stop "The name server does not accept its setting. Tell us; remove it with: sudo bash second-relay.sh remove"
systemctl disable --now unbound-resolvconf 2>/dev/null || true   # the server's own look-ups stay as they were
SAID="$(try "$NEW" "$NEW/relays.mjs" "$NAME")" || stop "The fetched program does not start here, so it was not put in place. Tell us: $(grep Error <<< "$SAID" | head -n 1 || true)"

if [ -f "$DIR/server.mjs" ] && ! cmp -s "$NEW/server.mjs" "$DIR/server.mjs"; then echo "The program is a new one."; fi
echo "The program's checksum: $(sha256sum "$NEW/server.mjs" | cut -d' ' -f1)"
cp "$NEW/server.mjs" "$NEW/relays.mjs" "$DIR/"; echo "$NAME" > "$DIR/name"; chmod 0755 "$DIR"; chmod 0644 "$DIR"/*
cat > "$UNIT" <<END
[Unit]
Description=Foldbase relay
After=network-online.target unbound.service
Wants=network-online.target unbound.service

[Service]
DynamicUser=yes
ExecStart=/usr/bin/env node /opt/foldbase-relay/server.mjs --port 8794 --relays /opt/foldbase-relay/relays.mjs --me $NAME --resolver 127.0.0.1:5335 --origin https://foldbase.org --origin https://appassets.androidplatform.net
Restart=always
RestartSec=2
MemoryMax=256M
MemorySwapMax=0
LimitCORE=0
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
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active' && ! ufw status | grep -q '^80,443/tcp '; then ufw allow 80,443/tcp >/dev/null; touch "$DIR/ufw"; fi   # noted, so that remove takes it back
systemctl daemon-reload; systemctl enable unbound foldbase-relay caddy; systemctl restart unbound foldbase-relay caddy
echo "Waiting for its certificate..."; for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do health "$NAME" && break; sleep 5; done
check "$NAME"
echo "Now tell us its address, wss://$NAME/pipe/, and the name to show for who runs it."
