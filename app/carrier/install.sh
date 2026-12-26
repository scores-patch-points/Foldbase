#!/bin/sh
# Installs the carrier beside what is already on the machine. As root:   sh app/carrier/install.sh        undo:  sh app/carrier/uninstall.sh
# It adds: the user foldbase-carrier, /opt/foldbase-carrier, /var/lib/foldbase-carrier, one unit, /usr/local/bin/foldbase-carrier, and between two marker lines in the Caddyfile a `handle /carry` block
# for the site named by CARRIER_HOST. It opens no port (Caddy already answers on 443) and touches no other unit, though Caddy is restarted once (its admin socket is off on the Hetzner box, so no reload).
# Settings (environment): CARRIER_HOST (matrix.foldbase.org) CARRIER_PORT (8870) CARRIER_DISK_MB (2048) CARRIER_DAILY_MB (20000) CARRIER_KEEP_FREE_MB (5000)
# CARRIER_PREFIX=<dir> roots every path under <dir> and skips users, systemd and Caddy commands: for tests.
set -eu
P="${CARRIER_PREFIX:-}"; HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$(dirname "$HERE")"
HOST="${CARRIER_HOST:-matrix.foldbase.org}"; PORT="${CARRIER_PORT:-8870}"; DISK="${CARRIER_DISK_MB:-2048}"; DAILY="${CARRIER_DAILY_MB:-20000}"; FREE="${CARRIER_KEEP_FREE_MB:-5000}"
die() { echo "$1" >&2; exit 1; }
for n in "$PORT" "$DISK" "$DAILY" "$FREE"; do case "$n" in ''|*[!0-9]*) die "not a whole number: $n" ;; esac; done
case "$HOST" in ''|*[!0-9a-zA-Z.-]*) die "not a host name: $HOST" ;; esac
APP="$P/opt/foldbase-carrier"; DATA="$P/var/lib/foldbase-carrier"; UNIT="$P/etc/systemd/system/foldbase-carrier.service"; BIN="$P/usr/local/bin/foldbase-carrier"; CADDY="$P/etc/caddy/Caddyfile"
[ -n "$P" ] || [ "$(id -u)" = 0 ] || die "run as root"
NODE="$(command -v node || true)"; [ -n "$NODE" ] || die "node (18.15 or newer) is needed"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>18||(a===18&&b>=15)?0:1)' || die "node 18.15 or newer is needed"
# everything is checked before anything is changed
[ -f "$CADDY" ] || die "no Caddyfile at $CADDY: nothing was changed"
[ "$(grep -c "^$HOST[[:space:]]*{[[:space:]]*\$" "$CADDY")" = 1 ] || die "the Caddyfile has no single line '$HOST {': add the block from README.md by hand. Nothing was changed"
if ! grep -q '^# BEGIN foldbase-carrier' "$CADDY" && grep -q '/carry' "$CADDY"; then die "the Caddyfile already says something about /carry: nothing was changed"; fi
if [ -z "$P" ]; then
  AVAIL=$(df -Pm /var/lib | awk 'NR==2{print $4}'); [ "$AVAIL" -ge $((DISK + FREE)) ] || die "only ${AVAIL} MB free: $DISK for cells and $FREE to stay free do not fit"
  id foldbase-carrier >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin foldbase-carrier
fi
umask 022
rm -rf "$APP"; mkdir -p "$DATA" "$(dirname "$UNIT")" "$(dirname "$BIN")"
while IFS= read -r f; do [ -n "$f" ] || continue; mkdir -p "$APP/$(dirname "$f")"; cp "$SRC/$f" "$APP/$f"; done < "$HERE/FILES"
sed -e "s#@NODE@#$NODE#" -e "s#@PORT@#$PORT#" -e "s#@DISK@#$DISK#" -e "s#@DAILY@#$DAILY#" -e "s#@FREE@#$FREE#" "$HERE/foldbase-carrier.service" > "$UNIT"
sed "s#@PORT@#$PORT#" "$HERE/foldbase-carrier" > "$BIN"; chmod 755 "$BIN"
if ! grep -q '^# BEGIN foldbase-carrier' "$CADDY"; then
  awk -v host="$HOST" -v port="$PORT" '{ print } $0 ~ "^" host "[[:space:]]*[{][[:space:]]*$" { print "# BEGIN foldbase-carrier"; print "\thandle /carry {"; print "\t\treverse_proxy 127.0.0.1:" port; print "\t}"; print "# END foldbase-carrier" }' "$CADDY" > "$CADDY.carrier-new"
  if [ -z "$P" ]; then caddy validate --config "$CADDY.carrier-new" --adapter caddyfile >/dev/null 2>&1 || { rm -f "$CADDY.carrier-new"; die "the new Caddyfile did not validate: it was left as it was (run uninstall.sh)"; }; fi
  cat "$CADDY.carrier-new" > "$CADDY"; rm -f "$CADDY.carrier-new"
fi
if [ -z "$P" ]; then
  chown -R foldbase-carrier:foldbase-carrier "$DATA"; chmod 700 "$DATA"
  systemctl daemon-reload; systemctl enable --now foldbase-carrier; systemctl restart caddy
  # its first start writes the whole disk file before it answers (8 s for 2 GB on the Hetzner box, 2026-12-26)
  n=0; until curl -fsS "http://127.0.0.1:$PORT/carry/status" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 120 ] || break; sleep 1; done
  curl -fsS "http://127.0.0.1:$PORT/carry/status" >/dev/null || die "the carrier did not start: journalctl -u foldbase-carrier -n 30"
fi
echo "installed: https://$HOST/carry. Switch and meter: foldbase-carrier on|off|status"
