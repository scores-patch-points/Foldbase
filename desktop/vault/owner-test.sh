#!/bin/bash
# What only you can check: a real hidden login, the real service, the real Touch ID. Made-up data only. It makes the vault, tries it, and takes it all away again.
#   bash desktop/vault/owner-test.sh          (asks for your password once, then for one or more touches)
# It stops if a vault is already on this Mac.
set -u; [ "$(id -u)" != 0 ] || { echo "Run it as yourself, not with sudo."; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd); SRC=$(cd "$HERE/../.." && pwd); PLACE="/Library/Application Support/FoldbaseVault"
APP="${FOLDBASE_APP:-$HOME/Library/Application Support/Foldbase/desktop/node_modules/electron/dist/Foldbase.app}"; BIN="$APP/Contents/MacOS/Electron"; export ELECTRON_RUN_AS_NODE=1
[ -e "$PLACE" ] && { echo "There is already a vault here. Nothing was done."; exit 1; }
[ -x "$BIN" ] || { echo "Foldbase.app was not found. Say where: FOLDBASE_APP=/path/to/Foldbase.app"; exit 1; }
sudo -v || exit 1
done_() { sudo env ELECTRON_RUN_AS_NODE=1 "$BIN" "$HERE/owner-test.mjs" remove; [ -e "$PLACE" ] && echo "STILL THERE: $PLACE"; dscl . -read /Users/_foldbasevault >/dev/null 2>&1 && echo "LOGIN STILL THERE" || echo "The test vault is gone."; }
trap done_ EXIT; trap 'exit 1' INT TERM
sees() { sudo -n -u "$1" /usr/sbin/ioreg -n Root -d1 -a 2>/dev/null | /usr/bin/plutil -extract IOConsoleUsers json -o - - 2>/dev/null | grep -c kCGSSessionUserIDKey; }
sudo env ELECTRON_RUN_AS_NODE=1 "$BIN" "$HERE/owner-test.mjs" install "$(id -u)" "$SRC" "$APP" || exit 1
echo "The hidden login, asking about the screen itself: $(sees _foldbasevault) (1 is right)"
"$BIN" "$HERE/owner-test.mjs" use
echo "The editing login:"; id foldbaseedit; id -Gn foldbaseedit | grep -qwE 'admin' && echo "  ADMINISTRATOR, BAD" || echo "  not an administrator"
dscl . -read /Users/foldbaseedit Password | grep -q '\*$' && echo "  no password: nobody can log in as it until you set one" || echo "  HAS A PASSWORD, BAD"
sudo -n -u foldbaseedit ls "$HOME" >/dev/null 2>&1 && echo "  READS YOUR FOLDER, BAD" || echo "  cannot open your folder"
sudo -n -u foldbaseedit ls "$PLACE/data" >/dev/null 2>&1 && echo "  READS THE SEALED DATA, BAD" || echo "  the sealed data: refused"
echo "As you, without the vault:"; ls "$PLACE/data" 2>/dev/null && echo "  READ, BAD" || echo "  the sealed data: refused"
echo "The app's own copy (a minute):"; sudo env ELECTRON_RUN_AS_NODE=1 "$BIN" "$HERE/owner-test.mjs" install "$(id -u)" "$SRC" "$APP" app && "$BIN" "$HERE/owner-test.mjs" refused
[ -w "$PLACE/app/Foldbase.app/Contents/Resources/app/desktop/main.cjs" ] && echo "  YOU CAN CHANGE IT, BAD" || echo "  your programs cannot change it"
/usr/bin/codesign --verify --deep --strict "$PLACE/app/Foldbase.app" && echo "  its signature holds"
sudo cat "$PLACE/run/service.log" 2>/dev/null | head -5
