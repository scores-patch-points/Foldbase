#!/usr/bin/env bash
# Puts a website on a server of your own. The app shows this whole line, with your website's public key in it (it is not a secret):
#   curl -fsSL https://foldbase.org/deploy/site/install.sh | sudo bash -s -- KEY your.domain       Caddy in front: it gets the certificate by itself
#   curl -fsSL https://foldbase.org/deploy/site/install.sh | sudo bash -s -- KEY cloudflare        a Cloudflare tunnel in front, which you add with Cloudflare's own command (README.md)
# It installs three files in /opt/foldbase-site and a service that runs as a user of its own. Run again to update it or change the key. It leaves a Caddyfile that is already in use alone and says what to add.
# To remove:   systemctl disable --now foldbase-site; rm -r /opt/foldbase-site /etc/systemd/system/foldbase-site.service /var/lib/private/foldbase-site
# Testing without root:   SITE_PREFIX=/tmp/x SITE_SKIP_SYSTEM=1 ./install.sh KEY your.domain
set -euo pipefail
main() {
  local P="${SITE_PREFIX:-}" SKIP="${SITE_SKIP_SYSTEM:-0}" FROM="${SITE_FROM:-https://foldbase.org}" SITE="${1:-}" WHERE="${2:-}" HERE="" FRONT=proxy NODE f NEW
  # both are written into files that root reads: nothing but a key and a name gets that far
  [[ "$SITE" =~ ^[A-Za-z0-9_-]{80,100}$ ]] || { echo "The first word is the website's public key. Copy the whole line from the app." >&2; exit 1; }
  if [ "$WHERE" = cloudflare ]; then FRONT=cloudflare; else [[ "$WHERE" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$ ]] || { echo "The second word is your domain, like garden.example.org, or the word cloudflare." >&2; exit 1; }; fi
  if [ "$SKIP" != 1 ]; then
    [ "$(id -u)" = 0 ] || { echo "Run it with sudo." >&2; exit 1; }
    command -v systemctl >/dev/null || { echo "This needs a Linux server with systemd." >&2; exit 1; }
    if ! command -v node >/dev/null && command -v apt-get >/dev/null; then apt-get update -q && apt-get install -yq nodejs; fi
  fi
  NODE="$(command -v node || true)"; [ -n "$NODE" ] && [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "Node 18 or newer is needed. Install it, then run this again." >&2; exit 1; }
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/FILES" ]; then HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi   # run from a copy of the repository, or as it comes from the web
  NEW="$P/opt/foldbase-site.new"; rm -rf "$NEW"; mkdir -p "$NEW" "$P/etc/systemd/system"
  for f in cli-start.mjs site-bundle.mjs site-server.mjs; do if [ -n "$HERE" ]; then cp "$HERE/../../$f" "$NEW/$f"; else curl -fsSL --proto '=https' "$FROM/$f" -o "$NEW/$f"; fi; done
  if [ -n "$HERE" ]; then cp "$HERE/site.service" "$NEW/unit"; else curl -fsSL --proto '=https' "$FROM/deploy/site/site.service" -o "$NEW/unit"; fi
  sed -e "s#@NODE@#$NODE#" -e "s#@SITE@#$SITE#" -e "s#@FRONT@#$FRONT#" "$NEW/unit" > "$P/etc/systemd/system/foldbase-site.service"; rm "$NEW/unit"
  chmod 755 "$NEW"; chmod 644 "$NEW"/*; rm -rf "$P/opt/foldbase-site"; mv "$NEW" "$P/opt/foldbase-site"
  if [ "$SKIP" != 1 ]; then
    systemctl daemon-reload; systemctl enable -q foldbase-site; systemctl restart foldbase-site; sleep 1
    systemctl is-active --quiet foldbase-site || { echo "It did not start. See: journalctl -u foldbase-site -n 50" >&2; exit 1; }
  fi
  if [ "$FRONT" = cloudflare ]; then echo "The website is ready on this server. Now point your Cloudflare tunnel at http://localhost:8795"; return; fi
  local C="$P/etc/caddy/Caddyfile" BLOCK; BLOCK="$(printf '%s {\n\treverse_proxy 127.0.0.1:8795\n}' "$WHERE")"
  if [ "$SKIP" != 1 ] && ! command -v caddy >/dev/null && command -v apt-get >/dev/null; then
    if command -v ss >/dev/null && ss -Hltn '( sport = :80 or sport = :443 )' | grep -q .; then echo "Another web server is running here. Have it pass $WHERE on to http://127.0.0.1:8795"; return; fi
    apt-get install -yq caddy || true
  fi
  # ours to write only where there is nothing of anybody's: no file, the one we wrote, or the one that comes with Caddy
  if [ ! -f "$C" ] || head -1 "$C" | grep -q '^# foldbase-site' || head -1 "$C" | grep -q '^# The Caddyfile is an easy way'; then
    mkdir -p "$(dirname "$C")"; printf '# foldbase-site\n%s\n' "$BLOCK" > "$C"
    if [ "$SKIP" != 1 ]; then command -v caddy >/dev/null || { echo "Caddy is needed too. Install it, then run this again." >&2; exit 1; }; systemctl reload-or-restart caddy; fi
    echo "Done. Point $WHERE at this server if you have not, then press Connect in the app."
  else echo "Caddy is in use here already. Add this to $C and reload it:"; echo; echo "$BLOCK"; fi
}
main "$@"   # last, so that half a download does nothing
