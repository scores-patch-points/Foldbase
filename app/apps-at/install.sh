#!/bin/sh
# Gives the apps on a person's own computers an address each, <app>.apps.foldbase.org, so a phone can show them. As root:  sh app/apps-at/install.sh     undo:  sh app/apps-at/uninstall.sh
# It adds two sites to the Caddyfile, between two marker lines, and nothing else: no program, no port open to the world. See README.md. Run again, it writes them anew.
# APPS_HOST (apps.foldbase.org) APPS_FROM (foldbase.org) APPS_ASK (8876, on this machine only). APPS_PREFIX=<dir> roots every path there and skips Caddy: for tests.
set -eu
P="${APPS_PREFIX:-}"; HERE="$(cd "$(dirname "$0")" && pwd)"; HOST="${APPS_HOST:-apps.foldbase.org}"; FROM="${APPS_FROM:-foldbase.org}"; ASK="${APPS_ASK:-8876}"; CADDY="$P/etc/caddy/Caddyfile"
die() { echo "$1" >&2; exit 1; }
case "$ASK" in ''|*[!0-9]*) die "not a port: $ASK" ;; esac
for h in "$HOST" "$FROM"; do case "$h" in ''|*[!0-9a-z.-]*) die "not a host name: $h" ;; esac; done
[ -n "$P" ] || [ "$(id -u)" = 0 ] || die "run as root"
# everything is checked before anything is changed
[ -f "$CADDY" ] || die "no Caddyfile at $CADDY: nothing was changed"
[ "$(head -n 1 "$CADDY")" = "{" ] || die "the Caddyfile does not begin with its settings: nothing was changed"
NEW="$CADDY.apps-new"; WAS="$CADDY.apps-was"
sed '/^# BEGIN foldbase-apps/,/^# END foldbase-apps/d' "$CADDY" > "$WAS"
if grep -qE "on_demand|[*]\.$HOST" "$WAS"; then rm -f "$WAS"; die "the Caddyfile already says something about these addresses: nothing was changed"; fi
if [ -z "$P" ] && ! grep -q '^# BEGIN foldbase-apps' "$CADDY" && ss -ltnH "sport = :$ASK" | grep -q .; then rm -f "$WAS"; die "port $ASK is taken: set APPS_ASK. Nothing was changed"; fi
{ echo "{"; echo "# BEGIN foldbase-apps"; printf '\ton_demand_tls {\n\t\task http://127.0.0.1:%s/ask\n\t}\n' "$ASK"; echo "# END foldbase-apps"; tail -n +2 "$WAS"
  echo "# BEGIN foldbase-apps"; sed -e "s#@HOST@#$HOST#g" -e "s#@HOST_RE@#$(echo "$HOST" | sed 's/\./\\\\./g')#g" -e "s#@FROM@#$FROM#g" -e "s#@ASK@#$ASK#g" "$HERE/Caddyfile"; echo "# END foldbase-apps"; } > "$NEW"; rm -f "$WAS"
if [ -z "$P" ]; then caddy validate --config "$NEW" --adapter caddyfile >/dev/null 2>"$NEW.why" || { tail -n 2 "$NEW.why" >&2; rm -f "$NEW" "$NEW.why"; die "the new Caddyfile did not validate: it was left as it was"; }; rm -f "$NEW.why"; fi
[ -f "$CADDY.before-apps" ] || cp -p "$CADDY" "$CADDY.before-apps"; cat "$NEW" > "$CADDY"; rm -f "$NEW"
[ -n "$P" ] || systemctl reload caddy || { systemctl restart caddy; }
echo "installed: https://<app>.$HOST"
