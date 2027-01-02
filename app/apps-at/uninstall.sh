#!/bin/sh
# Takes away what install.sh added. As root:  sh app/apps-at/uninstall.sh
set -eu
CADDY="${APPS_PREFIX:-}/etc/caddy/Caddyfile"; [ -f "$CADDY" ] || { echo "no Caddyfile" >&2; exit 1; }
sed '/^# BEGIN foldbase-apps/,/^# END foldbase-apps/d' "$CADDY" > "$CADDY.apps-new"
if [ -z "${APPS_PREFIX:-}" ]; then caddy validate --config "$CADDY.apps-new" --adapter caddyfile >/dev/null 2>&1 || { rm -f "$CADDY.apps-new"; echo "what would be left does not validate: nothing was changed" >&2; exit 1; }; fi
cat "$CADDY.apps-new" > "$CADDY"; rm -f "$CADDY.apps-new"
[ -n "${APPS_PREFIX:-}" ] || systemctl reload caddy
echo "removed"
