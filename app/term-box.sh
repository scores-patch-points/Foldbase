#!/bin/sh
# term-box.sh: a box for everything the terminal in Foldbase installs (term-commands.mjs). One folder, this one:
#   term-box.sh    this file, out of reach of what runs in the box
#   inside/   the box's own home: programs, settings and data. All it can write, and all it can read of this person's
# The system itself refuses the rest: macOS its sandbox (sandbox-exec), Linux bubblewrap. Where there is neither, nothing runs.
#   sh term-box.sh               a shell in the box
#   sh term-box.sh 'command'     one command in the box
#   sh term-box.sh get node      fetch a tool into it: node, foldbase, rclone, aws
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
mkdir -p "$IN/bin" "$IN/tmp"; [ ! -L "$IN" ] && [ ! -L "$IN/tmp" ] && [ ! -L "$IN/bin" ] || no 'the folder inside is a link'

if [ "${1:-}" = get ]; then
  # what is fetched is checked against the sums its makers publish beside it, where they do
  sum='sumof() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d" " -f1; }; fit() { [ -n "$2" ] && [ "$(sumof "$1")" = "$2" ] || { echo "the download is not what its makers published" >&2; rm -f "$1"; exit 1; }; }
    os=$(uname -s | tr A-Z a-z); case $(uname -m) in x86_64) a=x64 b=amd64;; arm64|aarch64) a=arm64 b=arm64;; *) echo "no such tool for this processor" >&2; exit 1;; esac; W=$(mktemp -d "$TMPDIR/get.XXXXXX"); trap "rm -rf \"$W\"" EXIT; cd "$W"; '
  case "${2:-}" in
    node) set -- "$sum"'u=https://nodejs.org/dist/latest-v24.x; curl -fsSL $u/SHASUMS256.txt -o sums; f=$(grep -o "node-v[0-9.]*-$os-$a\.tar\.gz" sums | head -n 1); echo "$f"; curl -fL# "$u/$f" -o "$f"; fit "$f" "$(grep " $f\$" sums | cut -d" " -f1)"; rm -rf ~/node.new; mkdir ~/node.new; tar -xzf "$f" -C ~/node.new --strip-components 1; rm -rf ~/node "$f" sums; mv ~/node.new ~/node; node --version' ;;
    foldbase) set -- "$sum"'curl -fL# https://codeload.github.com/scores-patch-points/Foldbase/tar.gz/refs/heads/main -o fb.tgz; rm -rf ~/Foldbase.new; mkdir ~/Foldbase.new; tar -xzf fb.tgz -C ~/Foldbase.new --strip-components 1; rm -rf ~/Foldbase fb.tgz; mv ~/Foldbase.new ~/Foldbase; echo "Foldbase is in the box"' ;;
    rclone) set -- "$sum"'[ $os = darwin ] && os=osx; v=$(curl -fsSL https://downloads.rclone.org/version.txt | cut -d" " -f2); u=https://downloads.rclone.org/$v; f=rclone-$v-$os-$b.zip; curl -fsSL $u/SHA256SUMS -o sums; curl -fL# "$u/$f" -o "$f"; fit "$f" "$(grep " $f\$" sums | cut -d" " -f1)"; unzip -ojq "$f" "*/rclone" -d ~/bin; rm -f "$f" sums; rclone version | head -n 1' ;;
    aws) set -- 'python3 -m venv ~/awscli && ~/awscli/bin/pip install -q awscli && ln -sf ~/awscli/bin/aws ~/bin/aws && aws --version' ;;
    *) no 'get what? node, foldbase, rclone or aws' ;;
  esac
  set -- "set -e; $1"
fi
[ $# -le 1 ] || no 'put the command in quotes'
SH=/bin/sh; [ ! -x /bin/bash ] || SH=/bin/bash
# nothing of this shell's surroundings goes in: no tokens, no ssh agent
inside() { env -i HOME="$IN" TMPDIR="$IN/tmp" PATH="$IN/bin:$IN/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" TERM="${TERM:-xterm}" LANG="${LANG:-C.UTF-8}" USER="$(id -un)" SHELL="$SH" PS1='box$ ' FOLDBASE_BOX=1 BASH_SILENCE_DEPRECATION_WARNING=1 HISTFILE="$IN/.history" GIT_CONFIG_NOSYSTEM=1 "$@"; }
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
(deny network-outbound (remote unix-socket)) (allow network-outbound (literal \"/private/var/run/mDNSResponder\") (subpath \"$IN\"))
(deny network-outbound (remote ip \"localhost:*\")) (allow network-outbound$near)
(deny file-read-data) (allow file-read-data$tools (subpath \"$IN\"))
(deny file-read* (subpath \"/Library/Keychains\") (subpath \"/private/var/db/dslocal\"))
(deny file-write*) (allow file-write* (subpath \"$IN\") (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/tty\") (regex #\"^/dev/fd/\"))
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
if [ $# = 0 ]; then held "$SH" $plain -i; else held "$SH" $plain -c "$1"; fi
