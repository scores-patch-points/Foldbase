#!/bin/sh
# Installs or removes the Foldbase helper node on THIS computer (see README.md).
#   Linux (systemd), as root:   sudo sh app/helper/install.sh [options]          sudo sh app/helper/install.sh --remove
#   macOS, as yourself:         sh app/helper/install.sh [options]               sh app/helper/install.sh --remove
# options: --port N --listen ADDR --disk-mb N --memory-mb N --daily-mb N --allow RANGES --public
# other:   --route   print the app route, which holds the store token        --remove --purge   also delete the token and what is stored
# HELPER_PREFIX=<dir> roots every path under <dir> and drops the root check, for tests (HELPER_OS names the system).
set -eu
P="${HELPER_PREFIX:-}"; OS="${HELPER_OS:-$(uname -s)}"
HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$(dirname "$HERE")"
die() { echo "$1" >&2; exit 1; }

ACTION=install; PURGE=0; PORT=8792; LISTEN=0.0.0.0; DISK=5000; MEMORY=256; DAILY=2000; ALLOW=""; PUBLIC=0; STAMP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --remove) ACTION=remove ;;
    --purge) PURGE=1 ;;
    --route) ACTION=route ;;
    --public) PUBLIC=1 ;;
    --port|--listen|--disk-mb|--memory-mb|--daily-mb|--allow|--stamp)
      [ $# -gt 1 ] || die "$1 needs a value"
      case "$2" in ''|*[!0-9a-fA-F:./,]*) die "not a value for $1: $2" ;; esac   # nothing that could break out of a unit file
      case "$1" in --port) PORT=$2 ;; --listen) LISTEN=$2 ;; --disk-mb) DISK=$2 ;; --memory-mb) MEMORY=$2 ;; --daily-mb) DAILY=$2 ;; --allow) ALLOW=$2 ;; --stamp) STAMP=$2 ;; esac
      shift ;;
    *) die "not understood: $1" ;;
  esac
  shift
done
for n in "$PORT" "$DISK" "$MEMORY" "$DAILY"; do case "$n" in *[!0-9]*|0*) die "not a whole number above zero: $n" ;; esac; done
[ "$MEMORY" -ge 96 ] || die "--memory-mb must be 96 or more"

NAME=foldbase-helper; LABEL=app.foldbase.helper
case "$OS" in
  Linux)
    CODE="$P/opt/$NAME"; DATA="$P/var/lib/$NAME"; ETC="$P/etc/$NAME"; UNIT="$P/etc/systemd/system/$NAME.service"; ENVFILE="$ETC/env"
    [ -n "$P" ] || [ "$(id -u)" = 0 ] || die "run as root (sudo): it makes an unprivileged user and a system service" ;;
  Darwin)
    [ -n "$P" ] || [ "$(id -u)" != 0 ] || die "on macOS run as yourself, not root: it is a launch agent of your own"
    BASE="${P:-$HOME}/Library/Application Support/FoldbaseHelper"; CODE="$BASE/code"; DATA="$BASE/data"; ETC="$BASE"; ENVFILE="$BASE/token"; UNIT="${P:-$HOME}/Library/LaunchAgents/$LABEL.plist" ;;
  *) die "this installer knows Linux (systemd) and macOS, not $OS" ;;
esac

if [ "$ACTION" = route ]; then
  [ -r "$ENVFILE" ] || die "not installed here, or not yours to read"
  PORT=$(cat "$ETC/port"); TOKEN=$(sed 's/^HELPER_TOKEN=//' "$ENVFILE")
  echo "mailbox:http://$(hostname):$PORT#$TOKEN"
  exit 0
fi

if [ "$ACTION" = remove ]; then
  if [ "$OS" = Linux ]; then
    if [ -f "$UNIT" ]; then systemctl disable --now "$NAME" || die "could not stop the service; nothing was removed"; rm -f "$UNIT"; systemctl daemon-reload; fi
  else
    if [ -f "$UNIT" ]; then launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true; rm -f "$UNIT"; fi
  fi
  rm -rf "$CODE"
  if [ "$PURGE" = 1 ]; then
    rm -rf "$DATA" "$ETC"
    if [ "$OS" = Linux ] && id "$NAME" >/dev/null 2>&1; then userdel "$NAME" || true; fi
    echo "removed the helper, its token and what it held"
  else echo "removed the helper. Its token and the sealed pieces it held are kept ($DATA); --remove --purge deletes them"; fi
  exit 0
fi

if [ "$OS" = Linux ]; then command -v systemctl >/dev/null 2>&1 || die "systemd is needed (no systemctl here)"; fi
NODE="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node; do [ -n "$NODE" ] || { [ -x "$c" ] && NODE="$c"; } || true; done
[ -n "$NODE" ] || die "node (18.17 or newer) is needed: install it first"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>18||(a===18&&b>=17)?0:1)' || die "node 18.17 or newer is needed"
case "$NODE" in *[\"\<\>\&%\\]*) die "node is at a path this installer will not write into a service file: $NODE" ;; esac
if [ "$OS" = Linux ] && [ -z "$P" ]; then case "$NODE" in /home/*|/root/*) die "node is under $NODE, which the locked-down service cannot see: install node system-wide" ;; esac; fi

if [ "$OS" = Linux ] && ! id "$NAME" >/dev/null 2>&1; then useradd --system --no-create-home --shell /usr/sbin/nologin "$NAME"; fi

# only the files the helper loads (FILES), in the layout of app/
[ "$SRC" != "$CODE" ] || die "this is the installed copy: run install.sh from a checkout, or enrol.mjs, to install or change it (--route and --remove work here)"
umask 022
rm -rf "$CODE"; mkdir -p "$CODE" "$DATA" "$ETC" "$(dirname "$UNIT")"
while IFS= read -r f; do
  [ -n "$f" ] || continue
  mkdir -p "$CODE/$(dirname "$f")"; cp "$SRC/$f" "$CODE/$f"; chmod 644 "$CODE/$f"
done < "$HERE/FILES"

if [ ! -s "$ENVFILE" ]; then
  TOKEN=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  if [ "$OS" = Linux ]; then ( umask 077; echo "HELPER_TOKEN=$TOKEN" > "$ENVFILE" ); else ( umask 077; echo "$TOKEN" > "$ENVFILE" ); fi
fi
chmod 600 "$ENVFILE"; echo "$PORT" > "$ETC/port"

set -- --dir "$DATA" --port "$PORT" --listen "$LISTEN" --disk-mb "$DISK" --memory-mb "$MEMORY" --daily-mb "$DAILY"
[ -z "$ALLOW" ] || set -- "$@" --allow "$ALLOW"
[ "$PUBLIC" = 0 ] || set -- "$@" --public
[ "$OS" = Linux ] || set -- "$@" --token-file "$ENVFILE"
HEAP=$((MEMORY * 3 / 4))

if [ "$OS" = Linux ]; then
  chown -R "$NAME:$NAME" "$DATA"; chmod 700 "$DATA"
  ARGS=""; for a in "$@"; do ARGS="$ARGS \"$a\""; done
  # a second gate, in the kernel, unless the owner made this device public
  FENCE=""; if [ "$PUBLIC" = 0 ]; then FENCE="IPAddressDeny=any
IPAddressAllow=localhost link-local 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fc00::/7"
    [ -z "$ALLOW" ] || FENCE="$FENCE $(echo "$ALLOW" | tr ',' ' ')"; fi
  cat > "$UNIT" <<UNIT
[Unit]
Description=Foldbase helper node (holds sealed pieces; no content keys)
After=network.target

[Service]
User=$NAME
Group=$NAME
EnvironmentFile=$ENVFILE
ExecStart="$NODE" --max-old-space-size=$HEAP "$CODE/helper/helper.mjs"$ARGS
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictNamespaces=yes
RestrictSUIDSGID=yes
LockPersonality=yes
ReadWritePaths=$DATA
MemoryMax=${MEMORY}M
MemorySwapMax=0
TasksMax=64
LimitNOFILE=256
$FENCE

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable "$NAME"
  systemctl restart "$NAME"
  sleep 1; systemctl is-active --quiet "$NAME" || die "the service did not stay up: journalctl -u $NAME -n 20"
else
  chmod 700 "$DATA"
  xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "  <key>Label</key><string>$LABEL</string>"
    echo '  <key>ProgramArguments</key><array>'
    for a in "$NODE" "--max-old-space-size=$HEAP" "$CODE/helper/helper.mjs" "$@"; do echo "    <string>$(xml "$a")</string>"; done
    echo '  </array>'
    echo '  <key>RunAtLoad</key><true/>'
    echo '  <key>KeepAlive</key><true/>'
    echo '  <key>ThrottleInterval</key><integer>30</integer>'
    echo '  <key>ProcessType</key><string>Background</string>'
    echo '  <key>Umask</key><integer>63</integer>'
    echo "  <key>StandardOutPath</key><string>$(xml "$ETC/helper.log")</string>"
    echo "  <key>StandardErrorPath</key><string>$(xml "$ETC/helper.log")</string>"
    echo '</dict></plist>'
  } > "$UNIT"
  : > "$ETC/helper.log"
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$UNIT" || die "launchd would not start it (is this user logged in at the screen?). It will start at the next login."
fi
# written last, so an install that stopped half way is tried again by enrol.mjs
[ -z "$STAMP" ] || echo "$STAMP" > "$CODE/STAMP"
echo "helper installed, port $PORT. Its app route:  sh $CODE/helper/install.sh --route"
