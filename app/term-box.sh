#!/bin/sh
# term-box.sh: a box for everything the terminal in Foldbase installs (term-commands.mjs). One folder, this one:
#   term-box.sh    this file, out of reach of what runs in the box
#   inside/   the box's own home: programs, settings and data. All it can write, and all it can read of this person's
#   box.phr   macOS: what inside/ is made of. One file, every piece of bytes in it once; inside/ is there while something uses it (tools/box-phr.mjs)
#   opener/   macOS: what opens that file, which the file cannot hold itself: a Node and the part of Foldbase that reads it. In a sandbox too: it reaches this folder, and nothing beyond this computer
# The system itself refuses the rest: macOS its sandbox (sandbox-exec), Linux bubblewrap. Where there is neither, nothing runs.
#   sh term-box.sh               a shell in the box
#   sh term-box.sh 'command'     one command in the box
#   sh term-box.sh make          the box itself; again, to bring its opener up to date
#   sh term-box.sh get node      fetch a tool into it: node, foldbase, rclone, aws
#   sh term-box.sh remove        everything installed, and every file stored in it
# OUT OF ITS REACH: other files of the person's, keychains, the clipboard, other programs and their windows, root (sudo), what starts by itself, and (macOS) services on this computer but the ports below.
# IN ITS REACH: the internet, and other machines on the same network; it has to fetch and to serve. Delete this folder and everything it installed is gone.
set -eu
umask 077
D=$(cd "$(dirname "$0")" && pwd -P); IN=$D/inside
PORTS='8790 8852 8853 8855'   # what the commands here serve on, for one thing in the box to reach another
no() { echo "box: $*" >&2; exit 1; }
case "$D" in *[\"\\]*) no 'this folder has a name the box cannot hold' ;; esac
[ "$(id -u)" != 0 ] || no 'not as root: use your own account'
[ -z "${FOLDBASE_BOX:-}" ] || no 'you are in the box already: leave out "sh term-box.sh"'
[ ! -L "$IN" ] || no 'the folder inside is a link'
OS=$(uname -s); SELF=$D/term-box.sh

# --- the .phr file: put there as the folder inside/ when a command needs it, and away again by its opener ---
there() { [ -f "$D/open.pid" ] && kill -0 "$(cat "$D/open.pid")" 2>/dev/null && mount | grep -qF " on $IN (nfs"; }
opened() {
  for n in 1 2 3; do
    # one at a time: another command may be opening it this moment. One that was stopped midway holds nobody up
    until there || mkdir "$D/opening" 2>/dev/null; do o=$(cat "$D/opening/by" 2>/dev/null || true); if [ -n "$o" ] && ! kill -0 "$o" 2>/dev/null; then rm -rf "$D/opening"; else sleep 0.1; fi; done
    if ! there; then
      trap 'rm -rf "$D/opening"' EXIT; trap 'exit 130' INT TERM HUP; echo $$ > "$D/opening/by"
      rm -f "$D/open.pid"; : > "$D/opener.log"
      P="(version 1) (allow default) (deny appleevent-send job-creation lsopen) (deny network-outbound) (allow network-outbound (remote ip \"localhost:*\"))
(deny file-write*) (allow file-write* (subpath \"$D\") (literal \"/dev/null\")) (deny file-read-data (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/Library/Keychains\")) (allow file-read-data (subpath \"$D\"))"
      (cd "$D" && trap '' HUP && exec env -i HOME="$D" TMPDIR="$D" PATH=/usr/bin:/bin:/usr/sbin:/sbin /usr/bin/sandbox-exec -p "$P" "$D/opener/node" "$D/opener/Foldbase/tools/box-phr.mjs" "$D" </dev/null >"$D/opener.log" 2>&1) & w=$!
      k=0; until there; do k=$((k+1)); [ $k != 40 ] || echo 'box: opening. If this Mac asks to allow files on a network volume, that is the box: choose Allow' >&2; kill -0 $w 2>/dev/null || { there && break; cat "$D/opener.log" >&2; no 'the file would not open, so nothing was run'; }; sleep 0.1; done
    fi
    [ "$(cat "$D/opening/by" 2>/dev/null)" != $$ ] || rm -rf "$D/opening"; trap - EXIT INT TERM HUP
    # standing in it, it cannot be put away; so it is looked at again from there
    cd "$IN" 2>/dev/null && there && return 0
    cd "$D"
  done
  no 'the file would not stay open, so nothing was run'
}
closed() { [ -f "$D/open.pid" ] || return 0; p=$(cat "$D/open.pid"); kill "$p" 2>/dev/null || { rm -f "$D/open.pid"; return 0; }; for n in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$p" 2>/dev/null || return 0; sleep 1; done; no 'something in the box is still running: stop it first'; }

if [ "${1:-}" = remove ] && [ $# = 1 ]; then cd "$D"; closed; ! mount | grep -qF " on $IN (nfs" || no 'the folder is still there: try again'; rm -rf "$IN" "$D/opener" "$D/tmp" "$D"/box.phr* "$D/box.key" "$D"/new.phr* "$D"/open*; rm -f "$SELF"; cd /; rmdir "$D" 2>/dev/null || true; echo 'The box is gone'; exit 0; fi
MAKE=; if [ "${1:-}" = make ] && [ $# = 1 ]; then
  [ "$OS" = Darwin ] || { set -- 'echo The box is ready'; }   # typed gap: on Linux only root may show a file as a folder, so there inside/ is a plain folder
  if [ "$OS" = Darwin ]; then closed; MAKE=1; IN=$D/opener; fi
fi
PHR=; [ "$OS" != Darwin ] || [ -n "$MAKE" ] || [ ! -e "$D/opener/node" ] || PHR=1
[ -n "$PHR" ] || [ ! -e "$D/box.phr" ] || [ -n "$MAKE" ] || no 'its opener is gone: sh term-box.sh make'
[ -z "$PHR" ] || opened
TMP=$IN/tmp; [ -z "$PHR" ] || TMP=$D/tmp   # what is thrown away again does not go through the file
mkdir -p "$IN/bin" "$TMP"; [ ! -L "$TMP" ] && [ ! -L "$IN/bin" ] || no 'the folder inside is a link'

if [ -n "$MAKE" ] || [ "${1:-}" = get ]; then
  # what is fetched is checked against the sums its makers publish beside it, where they do
  sum='sumof() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d" " -f1; }; fit() { [ -n "$2" ] && [ "$(sumof "$1")" = "$2" ] || { echo "the download is not what its makers published" >&2; rm -f "$1"; exit 1; }; }
    os=$(uname -s | tr A-Z a-z); case $(uname -m) in x86_64) a=x64 b=amd64;; arm64|aarch64) a=arm64 b=arm64;; *) echo "no such tool for this processor" >&2; exit 1;; esac; W=$(mktemp -d "$TMPDIR/get.XXXXXX"); trap "rm -rf \"$W\"" EXIT; cd "$W"; '
  nodeat='u=https://nodejs.org/dist/latest-v24.x; curl -fsSL $u/SHASUMS256.txt -o sums; f=$(grep -o "node-v[0-9.]*-$os-$a\.tar\.gz" sums | head -n 1); echo "$f"; curl -fL# "$u/$f" -o "$f"; fit "$f" "$(grep " $f\$" sums | cut -d" " -f1)"; '
  from='curl -fL# https://codeload.github.com/scores-patch-points/Foldbase/tar.gz/refs/heads/main -o fb.tgz; '
  case "${MAKE:+make}${2:-}" in
    make) set -- "$sum$nodeat$from"'tar -xzf "$f" --strip-components 2 "*/bin/node"; mkdir fb; tar -xzf fb.tgz -C fb --strip-components 1; cd fb; for p in app/*.mjs app/*.js app/hyphae app/keys app/inbox app/vendor/pharos app/vendor/noble-secp256k1 app/vendor/pipe app/vendor/dafthunk tools/*.mjs; do mkdir -p "../Foldbase/${p%/*}"; mv "$p" "../Foldbase/$p"; done; cd ..; rm -rf ~/Foldbase; mv Foldbase ~/Foldbase; mv -f node ~/node; rm -rf ~/bin' ;;
    node) set -- "$sum$nodeat"'rm -rf ~/node.new; mkdir ~/node.new; tar -xzf "$f" -C ~/node.new --strip-components 1; rm -rf ~/node "$f" sums; mv ~/node.new ~/node; node --version' ;;
    foldbase) set -- "$sum$from"'rm -rf ~/Foldbase.new; mkdir ~/Foldbase.new; tar -xzf fb.tgz -C ~/Foldbase.new --strip-components 1; rm -rf ~/Foldbase fb.tgz; mv ~/Foldbase.new ~/Foldbase; echo "Foldbase is in the box"' ;;
    rclone) set -- "$sum"'[ $os = darwin ] && os=osx; v=$(curl -fsSL https://downloads.rclone.org/version.txt | cut -d" " -f2); u=https://downloads.rclone.org/$v; f=rclone-$v-$os-$b.zip; curl -fsSL $u/SHA256SUMS -o sums; curl -fL# "$u/$f" -o "$f"; fit "$f" "$(grep " $f\$" sums | cut -d" " -f1)"; unzip -ojq "$f" "*/rclone" -d ~/bin; rm -f "$f" sums; rclone version | head -n 1' ;;
    aws) set -- 'python3 -m venv ~/awscli && ~/awscli/bin/pip install -q awscli && ln -sf ~/awscli/bin/aws ~/bin/aws && aws --version' ;;
    *) no 'get what? node, foldbase, rclone or aws' ;;
  esac
  set -- "set -e; $1"
fi
[ $# -le 1 ] || no 'put the command in quotes'
SH=/bin/sh; [ ! -x /bin/bash ] || SH=/bin/bash
# nothing of this shell's surroundings goes in: no tokens, no ssh agent
inside() { env -i HOME="$IN" TMPDIR="$TMP" PATH="$IN/bin:$IN/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" TERM="${TERM:-xterm}" LANG="${LANG:-C.UTF-8}" USER="$(id -un)" SHELL="$SH" PS1='box$ ' FOLDBASE_BOX=1 BASH_SILENCE_DEPRECATION_WARNING=1 HISTFILE="$IN/.history" GIT_CONFIG_NOSYSTEM=1 "$@"; }
case "$SH" in */bash) plain='--noprofile --norc' ;; *) plain= ;; esac
cd "$IN"

case "$(uname -s)" in
Darwin)
  [ -x /usr/bin/sandbox-exec ] || no 'this Mac has no sandbox, so nothing was run'
  near=; for p in $PORTS; do near="$near (remote ip \"localhost:$p\")"; done
  # of the terminals, its own and those it makes: another window's would give it what is typed there. And it may not type into its own, which the shell outside reads after it
  mine=; if [ -t 0 ]; then mine=" (literal \"$(tty)\")"; fi
  tools=; for p in / /System /Library /usr /bin /sbin /opt /private/etc /private/var/db /private/var/select /Applications/Xcode.app /dev; do case $p in /) tools="$tools (literal \"/\")" ;; *) tools="$tools (subpath \"$p\")" ;; esac; done
  P="(version 1) (allow default)
(deny appleevent-send job-creation lsopen iokit-open file-write-setugid file-link)
(deny mach-lookup) (allow mach-lookup (global-name \"com.apple.system.opendirectoryd.libinfo\") (global-name \"com.apple.system.opendirectoryd.membership\") (global-name \"com.apple.trustd\") (global-name \"com.apple.trustd.agent\") (global-name \"com.apple.system.notification_center\") (global-name \"com.apple.SystemConfiguration.configd\") (global-name \"com.apple.SystemConfiguration.DNSConfiguration\"))
(deny mach-register) (deny signal) (allow signal (target same-sandbox)) (deny process-info*) (allow process-info* (target same-sandbox))
(deny network-outbound (remote unix-socket)) (allow network-outbound (literal \"/private/var/run/mDNSResponder\") (subpath \"$IN\") (subpath \"$TMP\"))
(deny network-outbound (remote ip \"localhost:*\")) (allow network-outbound$near)
(deny file-read-data) (allow file-read-data$tools (subpath \"$IN\") (subpath \"$TMP\"))
(deny file-read* (subpath \"/Library/Keychains\") (subpath \"/private/var/db/dslocal\"))
(deny file-write*) (allow file-write* (subpath \"$IN\") (subpath \"$TMP\") (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/tty\") (regex #\"^/dev/fd/\"))
(deny file-read* file-write* file-ioctl (regex #\"^/dev/(pty|tty)[a-z][0-9a-f]+\$\")) (allow pseudo-tty) (allow file-read* file-write* file-ioctl (literal \"/dev/ptmx\")$mine (require-all (regex #\"^/dev/ttys[0-9]+\$\") (extension \"com.apple.sandbox.pty\")))
(deny file-ioctl (ioctl-command TIOCSTI))"
  held() { inside /usr/bin/sandbox-exec -p "$P" "$@"; }
  ;;
Linux)
  # by its whole name: the box has programs of its own, and one called bwrap would be run out here
  BW=$(command -v bwrap) || no 'nothing was run: this needs bubblewrap. Somebody with the password runs: sudo apt install bubblewrap (or dnf, pacman)'
  case "$BW" in "$IN"/*) no 'that bwrap is from the box' ;; /*) ;; *) no 'bwrap is not a program here' ;; esac
  set -- "$#" "$@"; n=$1; shift; word=${1:-}
  set -- --unshare-all --share-net --die-with-parent --cap-drop ALL --hostname box --ro-bind /usr /usr --proc /proc --dev /dev --tmpfs /tmp
  for p in /bin /sbin /lib /lib32 /lib64; do if [ -L $p ]; then set -- "$@" --symlink "$(readlink $p)" $p; elif [ -d $p ]; then set -- "$@" --ro-bind $p $p; fi; done
  for p in ssl pki ca-certificates hosts resolv.conf nsswitch.conf passwd group alternatives ld.so.cache ld.so.conf ld.so.conf.d localtime protocols services; do [ ! -e /etc/$p ] || set -- "$@" --ro-bind "$(readlink -f /etc/$p)" /etc/$p; done
  set -- "$@" --bind "$IN" "$IN" --remount-ro / --chdir "$IN"   # what is written anywhere else is refused, not lost without a word
  # a program that shares this terminal could type into it once it is done. Where the system still allows that, the box gets a terminal of its own
  own=; [ "$(cat /proc/sys/dev/tty/legacy_tiocsti 2>/dev/null || echo 1)" = 0 ] || own=1
  if [ -n "$own" ]; then set -- "$@" --new-session; if [ -t 0 ]; then command -v script >/dev/null || no 'nothing was run: this needs the program "script" (util-linux)'; if [ "$n" = 0 ]; then inside "$BW" "$@" script -qec "$SH $plain -i" /dev/null; else inside WORD="$word" "$BW" "$@" script -qec "$SH $plain -c \"\$WORD\"" /dev/null; fi; exit; fi; fi
  if [ "$n" = 0 ]; then inside "$BW" "$@" "$SH" $plain; else inside "$BW" "$@" "$SH" $plain -c "$word"; fi; exit
  ;;
*) no 'this system has no box yet, so nothing was run' ;;
esac

# a box that does not hold is not used: it is asked for something it must refuse, each time
if held /bin/sh -c "echo x > \"$D/.out\"" 2>/dev/null || [ -e "$D/.out" ]; then rm -f "$D/.out"; no 'the sandbox did not hold, so nothing was run'; fi
held /usr/bin/true || no 'the sandbox did not start, so nothing was run'
if [ -n "$MAKE" ]; then held "$SH" $plain -c "$1" || no 'the opener was not fetched'; rm -rf "$D/opener/tmp"; exec sh "$SELF" 'echo The box is ready'; fi
if [ $# = 0 ]; then held "$SH" $plain -i; else held "$SH" $plain -c "$1"; fi
