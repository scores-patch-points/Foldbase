#!/bin/sh
# Takes out exactly what install.sh put in, the list too. Nothing else is touched. As root.
set -eu
P="${FIND_PREFIX:-}"; CADDY="$P/etc/caddy/Caddyfile"; UNIT="$P/etc/systemd/system/foldbase-find.service"
[ -n "$P" ] || [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
if [ -z "$P" ] && [ -f "$UNIT" ]; then systemctl disable --now foldbase-find; fi
if [ -f "$CADDY" ] && grep -q '^# BEGIN foldbase-find' "$CADDY"; then
  grep -q '^# END foldbase-find' "$CADDY" || { echo "the Caddyfile has a begin marker and no end: fix it by hand" >&2; exit 1; }
  sed '/^# BEGIN foldbase-find/,/^# END foldbase-find/d' "$CADDY" > "$CADDY.find-new"; cat "$CADDY.find-new" > "$CADDY"; rm -f "$CADDY.find-new"
  if [ -z "$P" ]; then systemctl restart caddy; fi
fi
rm -f "$UNIT"; rm -rf "$P/opt/foldbase-find" "$P/var/lib/foldbase-find"
if [ -z "$P" ]; then systemctl daemon-reload; if id foldbase-find >/dev/null 2>&1; then userdel foldbase-find; fi; fi
echo "removed the find-me list"
