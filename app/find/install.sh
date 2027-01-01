#!/bin/sh
# Installs the find-me list beside what is already on the machine. As root:   sh app/find/install.sh        undo:  sh app/find/uninstall.sh
# It adds: the user foldbase-find, /opt/foldbase-find, /var/lib/foldbase-find, one unit, and between two marker lines in the Caddyfile a `handle /find/*` block for the site named by FIND_HOST.
# It opens no port. Caddy is restarted once. Run again, it updates the program and keeps the list.
# FIND_HOST (matrix.foldbase.org) FIND_PORT (8875). FIND_PREFIX=<dir> roots every path there and skips users, systemd and Caddy: for tests.
set -eu
P="${FIND_PREFIX:-}"; HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$(dirname "$HERE")"; HOST="${FIND_HOST:-matrix.foldbase.org}"; PORT="${FIND_PORT:-8875}"
die() { echo "$1" >&2; exit 1; }
case "$PORT" in ''|*[!0-9]*) die "not a port: $PORT" ;; esac
case "$HOST" in ''|*[!0-9a-zA-Z.-]*) die "not a host name: $HOST" ;; esac
APP="$P/opt/foldbase-find"; DATA="$P/var/lib/foldbase-find"; UNIT="$P/etc/systemd/system/foldbase-find.service"; CADDY="$P/etc/caddy/Caddyfile"
[ -n "$P" ] || [ "$(id -u)" = 0 ] || die "run as root"
NODE="$(command -v node || true)"; [ -n "$NODE" ] || die "node (20 or newer) is needed"
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || die "node 20 or newer is needed"
# everything is checked before anything is changed
[ -f "$CADDY" ] || die "no Caddyfile at $CADDY: nothing was changed"
[ "$(grep -c "^$HOST[[:space:]]*{[[:space:]]*\$" "$CADDY")" = 1 ] || die "the Caddyfile has no single line '$HOST {'. Nothing was changed"
if ! grep -q '^# BEGIN foldbase-find' "$CADDY" && grep -q '/find' "$CADDY"; then die "the Caddyfile already says something about /find: nothing was changed"; fi
if [ -z "$P" ]; then
  if [ ! -f "$UNIT" ] && ss -ltnH "sport = :$PORT" | grep -q .; then die "port $PORT is taken: set FIND_PORT. Nothing was changed"; fi
  id foldbase-find >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin foldbase-find
fi
umask 022
rm -rf "$APP"; mkdir -p "$APP" "$DATA" "$(dirname "$UNIT")"
while IFS= read -r f; do [ -n "$f" ] || continue; mkdir -p "$APP/$(dirname "$f")"; cp "$SRC/$f" "$APP/$f"; done < "$HERE/FILES"
sed -e "s#@NODE@#$NODE#" -e "s#@PORT@#$PORT#" "$HERE/foldbase-find.service" > "$UNIT"
if ! grep -q '^# BEGIN foldbase-find' "$CADDY"; then
  awk -v host="$HOST" -v port="$PORT" '{ print } $0 ~ "^" host "[[:space:]]*[{][[:space:]]*$" { print "# BEGIN foldbase-find"; print "\thandle /find/* {"; print "\t\treverse_proxy 127.0.0.1:" port; print "\t}"; print "# END foldbase-find" }' "$CADDY" > "$CADDY.find-new"
  if [ -z "$P" ]; then caddy validate --config "$CADDY.find-new" --adapter caddyfile >/dev/null 2>&1 || { rm -f "$CADDY.find-new"; die "the new Caddyfile did not validate: it was left as it was (run uninstall.sh)"; }; fi
  [ -f "$CADDY.before-find" ] || cp -p "$CADDY" "$CADDY.before-find"; cat "$CADDY.find-new" > "$CADDY"; rm -f "$CADDY.find-new"; NEW=1
fi
if [ -z "$P" ]; then
  chown -R foldbase-find:foldbase-find "$DATA"; chmod 700 "$DATA"
  systemctl daemon-reload; systemctl enable foldbase-find; systemctl restart foldbase-find; [ -z "${NEW:-}" ] || systemctl restart caddy
  n=0; until curl -fsS "http://127.0.0.1:$PORT/find/health" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 20 ] || die "it did not start: journalctl -u foldbase-find -n 30"; sleep 1; done
fi
echo "installed: https://$HOST/find"
