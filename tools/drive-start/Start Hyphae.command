#!/bin/sh
# Opens this drive in a window that asks for the passphrase. Double-click it (Mac), or: sh "Start Hyphae.command" (Mac, Linux). With the word `menu` after it: more things to do, in the terminal. Foldbase.app runs it with `dialogs`: no terminal.
# It needs Node, a free program. If this computer has none, it offers to fetch it from nodejs.org, checks it, and keeps it in ~/.hyphae (nothing else is installed).
here=$(cd "$(dirname "$0")" && pwd) || exit 1
say() { printf '%s\n' "$*"; }
dialog() { /usr/bin/osascript -e 'on run a' -e 'display dialog (item 1 of a) buttons {item 2 of a, item 3 of a} default button 2 cancel button 1 with title "Foldbase"' -e 'end run' "$@" >/dev/null 2>&1; }   # what it says, the button for no, the button for yes
tell() { /usr/bin/osascript -e 'on run a' -e 'display dialog (item 1 of a) buttons {"OK"} default button 1 with title "Foldbase" with icon caution' -e 'end run' "$1" >/dev/null 2>&1; }
stop() { [ "$menu" = dialogs ] && { tell "$*"; exit 1; }; say "" "$*" ""; printf 'Press Return to close. '; read -r _; exit 1; }
menu=$1; trap : INT   # Ctrl+C closes the open drive, not this menu

out=""
for d in "$here" "$here"/*; do
  [ -f "$d/drive.json" ] || continue
  if [ -z "$out" ]; then out=$d; elif [ "$menu" = dialogs ]; then dialog "There is more than one Hyphae folder here. Which one?" "$(basename "$d")" "$(basename "$out")" && break; out=$d; else printf 'Use %s (y), or another one (Return)? ' "$(basename "$out")"; read -r a; case $a in y|Y) break;; *) out=$d;; esac; fi
done
[ -n "$out" ] || stop "There is no Hyphae folder beside this file."
tool="$out/tool/tools/seal-drive.mjs"
[ -f "$tool" ] || stop "The program is not on this drive yet. It is put here once everything has been moved in."

good() { [ -n "$1" ] && "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' >/dev/null 2>&1; }
find_node() { for n in "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.hyphae/node/bin/node"; do good "$n" && { node=$n; return 0; }; done; return 1; }
get_node() {
  from=${HYPHAE_NODE_FROM:-https://nodejs.org/dist/latest-v24.x}
  case "$(uname -s)" in Darwin) os=darwin;; Linux) os=linux;; *) return 1;; esac
  case "$(uname -m)" in arm64|aarch64) cpu=arm64;; x86_64|amd64) cpu=x64;; *) return 1;; esac
  tmp=$(mktemp -d) || return 1
  curl -fsSL "$from/SHASUMS256.txt" -o "$tmp/sums" || return 1
  file=$(awk -v e="-$os-$cpu.tar.gz" 'substr($2, length($2) - length(e) + 1) == e { print $2 }' "$tmp/sums"); want=$(awk -v f="$file" '$2 == f { print $1 }' "$tmp/sums")
  [ -n "$file" ] && [ -n "$want" ] || return 1
  say "Fetching $file ..."; curl -fL --progress-bar "$from/$file" -o "$tmp/node.tar.gz" || return 1
  if command -v shasum >/dev/null; then got=$(shasum -a 256 "$tmp/node.tar.gz"); else got=$(sha256sum "$tmp/node.tar.gz"); fi
  [ "${got%% *}" = "$want" ] || { say "What came is not what nodejs.org says it should be. It was not used."; rm -rf "$tmp"; return 1; }
  mkdir -p "$HOME/.hyphae/node" && tar -xzf "$tmp/node.tar.gz" -C "$HOME/.hyphae/node" --strip-components 1 || return 1
  rm -rf "$tmp"
}
if ! find_node; then
  need="Hyphae needs Node, a free program, and this computer has none that is new enough (22 or later)."
  if [ "$menu" = dialogs ]; then dialog "$need

Fetch it from nodejs.org now? It is about 50 MB and goes in a folder of its own, .hyphae, in your home folder." "Not now" "Fetch it" && a=y || exit 0
    /usr/bin/osascript -e 'display notification "Hyphae opens when it is here." with title "Fetching Node"' >/dev/null 2>&1
  else say "" "$need"; printf 'Fetch it from nodejs.org now, about 50 MB? (y/n) '; read -r a; fi
  case $a in y|Y) get_node && find_node || stop "Node could not be set up. Install it from https://nodejs.org and start this again.";; *) stop "Install Node from https://nodejs.org and start this again.";; esac
fi

if [ "$menu" != menu ]; then
  log="$HOME/.hyphae/window.log"; mkdir -p "$HOME/.hyphae"; : > "$log"
  # started as a program of its own, so that it goes on when this one, or the launcher, has ended
  pid=$("$node" -e 'const fs = require("fs"), [log, ...a] = process.argv.slice(1), f = fs.openSync(log, "a"), c = require("child_process").spawn(process.execPath, a, { detached: true, stdio: ["ignore", f, f] }); console.log(c.pid); c.unref()' "$log" "$tool" app "$out" ${HYPHAE_NO_WINDOW:+--no-window})
  i=0; while [ $i -lt 60 ] && ! grep -q open: "$log" && kill -0 $pid 2>/dev/null; do sleep 0.5; i=$((i + 1)); done
  grep -q open: "$log" && { say "" "Hyphae is open in its own window. You can close this one."; exit 0; }
  [ "$menu" = dialogs ] && stop "Hyphae did not open: $(tail -n 1 "$log")"
  say "" "The window did not open: $(tail -n 1 "$log")" "Here is the menu instead."
fi

name=$(basename "$out"); T=""; D=""; N=""; rule="------------------------------------------------"
if [ -t 1 ] && [ -z "$NO_COLOR" ]; then T=$(printf '\033[38;5;108m'); D=$(printf '\033[38;5;245m'); N=$(printf '\033[0m'); rule="$D$rule$N"; fi   # one accent, as in the readme
while :; do
  say "" "  ${T}HYPHAE${N} ${D}/${N} $name" "  $rule" \
    "  ${T}1${N}  Open it as a disk, with Flux Capacitor" \
    "  ${T}2${N}  Copy the files out as normal files" \
    "  ${T}3${N}  Check every piece, and tidy up" \
    "  ${T}4${N}  Read the instructions" \
    "  ${T}q${N}  Quit" "  $rule"
  printf '  Choose: '; read -r a || exit 0; say ""
  case $a in
    1) at="$HOME/Hyphae/$name"; say "Type the passphrase in the box that opens. It may be behind other windows." "The files will be in: $at" "If macOS asks to let Terminal open files on a network volume, that is this drive: choose Allow." ""
       "$node" "$tool" open "$out" "$at" --flux;;
    2) printf 'Put them in which new folder? (Return for %s) ' "$HOME/Restored from $name"; read -r at; [ -n "$at" ] || at="$HOME/Restored from $name"
       printf 'Only one file or folder of it? Type its path, or Return for everything: '; read -r part
       if [ -n "$part" ]; then "$node" "$tool" restore "$out" "$at" "$part"; else "$node" "$tool" restore "$out" "$at"; fi;;
    3) say "This reads the whole drive, which can take hours." "It also lets go of old versions, for good, as far as Flux Capacitor is set to."; printf 'Go on? (y/n) '; read -r a
       case $a in y|Y) "$node" "$tool" sleep "$out";; esac;;
    4) r="$here/README.html"; if command -v open >/dev/null; then open "$r"; elif command -v xdg-open >/dev/null; then xdg-open "$r"; else say "Open README.html in a browser."; fi;;
    q|Q) exit 0;;
  esac
done
