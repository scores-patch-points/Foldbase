#!/bin/sh
# Takes out exactly what install.sh put in: the unit, the two folders, the command, the marked lines of the Caddyfile, the user. Nothing else is touched. As root.
set -eu
P="${CARRIER_PREFIX:-}"; CADDY="$P/etc/caddy/Caddyfile"; UNIT="$P/etc/systemd/system/foldbase-carrier.service"
[ -n "$P" ] || [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
if [ -z "$P" ] && [ -f "$UNIT" ]; then systemctl disable --now foldbase-carrier; fi
if [ -f "$CADDY" ] && grep -q '^# BEGIN foldbase-carrier' "$CADDY"; then
  grep -q '^# END foldbase-carrier' "$CADDY" || { echo "the Caddyfile has a begin marker and no end: fix it by hand" >&2; exit 1; }
  sed '/^# BEGIN foldbase-carrier/,/^# END foldbase-carrier/d' "$CADDY" > "$CADDY.carrier-new"; cat "$CADDY.carrier-new" > "$CADDY"; rm -f "$CADDY.carrier-new"
  if [ -z "$P" ]; then systemctl restart caddy; fi
fi
rm -f "$UNIT" "$P/usr/local/bin/foldbase-carrier"
rm -rf "$P/opt/foldbase-carrier" "$P/var/lib/foldbase-carrier"
if [ -z "$P" ]; then systemctl daemon-reload; if id foldbase-carrier >/dev/null 2>&1; then userdel foldbase-carrier; fi; fi
echo "removed the carrier"
