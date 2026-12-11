#!/bin/sh
# hyphae-setup.sh: run as root on the machine that will hold the encrypted cold store (hyphae).
# It makes ONE account that can only transfer files, into ONE folder it cannot leave (a chroot), with a key that works only from the Matrix server's address.
# The machine stores ciphertext only: the Matrix server encrypts before anything is sent, and the key never comes here.
#   hyphae-setup.sh install    PUBLIC_KEY_FILE ALLOWED_SOURCE_ADDRESS
#   hyphae-setup.sh add-key    PUBLIC_KEY_FILE ALLOWED_SOURCE_ADDRESS     (the first half of a key rotation)
#   hyphae-setup.sh remove-key SHA256:FINGERPRINT                         (the second half)
#   hyphae-setup.sh list-keys
#   COLD_IMAGE_SIZE=500G hyphae-setup.sh install ...   makes the folder a fixed-size partition (a loop-mounted ext4 file at $COLD_ROOT.img, in /etc/fstab with nofail),
#                              so it can never use more than that, whatever the Matrix server does
#   hyphae-setup.sh remove     (removes the sshd rule, the keys and the account; the stored folder is left for you to delete)
# Settings (defaults in brackets): COLD_USER [foldbase-offload], COLD_ROOT [/mnt/foldbase-offload], SSHD_DROPIN_DIR [/etc/ssh/sshd_config.d],
# KEYS_FILE [/etc/ssh/$COLD_USER.keys], SSHD_CHECK [sshd -t], SSHD_RELOAD [systemctl reload ssh]. A reload keeps every open session.
set -eu
U=${COLD_USER:-foldbase-offload}; ROOT=${COLD_ROOT:-/mnt/foldbase-offload}; DROP=${SSHD_DROPIN_DIR:-/etc/ssh/sshd_config.d}
KEYS=${KEYS_FILE:-/etc/ssh/$U.keys}; CHECK=${SSHD_CHECK:-sshd -t}; RELOAD=${SSHD_RELOAD:-systemctl reload ssh}; RULE=$DROP/20-$U.conf
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 2; }
cmd=${1:-}; [ $# -gt 0 ] && shift

add_key() {   # $1 public key file, $2 address allowed to use it
  [ -f "$1" ] && [ -n "${2:-}" ] || { echo "need a public key file and the allowed source address" >&2; exit 2; }
  set -- "$1" "$2" "$(awk 'NR==1{print $1" "$2}' "$1")"
  case "$3" in ssh-ed25519\ *) ;; *) echo "only ed25519 keys are accepted" >&2; exit 2;; esac
  touch "$KEYS"; chmod 644 "$KEYS"; chown root:root "$KEYS"
  if grep -qF "$3" "$KEYS"; then echo "that key is already listed"; else printf 'restrict,from="%s" %s\n' "$2" "$3" >> "$KEYS"; echo "key added: $(echo "$3" | ssh-keygen -lf - | awk '{print $2}') (only from $2)"; fi
}

case "$cmd" in
install)
  [ -d "$(dirname "$ROOT")" ] || { echo "the parent of $ROOT does not exist" >&2; exit 2; }
  id "$U" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$ROOT" --shell /usr/sbin/nologin "$U"
  usermod -p '*' "$U"      # no password can ever match, and the account is not "locked" (a locked account is refused key logins by some sshd settings)
  install -d -m 755 -o root -g root "$ROOT"; install -d -m 755 -o root -g root "$ROOT/data"
  if [ -n "${COLD_IMAGE_SIZE:-}" ] && ! mountpoint -q "$ROOT/data"; then
    IMG=${COLD_IMAGE:-$ROOT.img}
    if [ ! -e "$IMG" ]; then
      want=$(numfmt --from=iec "$COLD_IMAGE_SIZE"); have=$(df --output=avail -B1 "$(dirname "$IMG")" | tail -n1)
      [ "$have" -gt $((want + want / 10)) ] || { echo "not enough free space for $COLD_IMAGE_SIZE (plus 10%) where $IMG would go" >&2; exit 1; }
      fallocate -l "$COLD_IMAGE_SIZE" "$IMG"; mkfs.ext4 -q -F -m 0 -L foldbase-cold "$IMG"
    fi
    chmod 600 "$IMG"; grep -qF "$IMG" /etc/fstab || echo "$IMG $ROOT/data ext4 loop,nosuid,nodev,noexec,nofail 0 2" >> /etc/fstab
    mount "$ROOT/data"
  fi
  chown "$U:$(id -gn "$U")" "$ROOT/data"; chmod 700 "$ROOT/data"
  add_key "$@"
  tmp=$(mktemp); cat > "$tmp" <<RULE
# written by hyphae-setup.sh: the only door for the Matrix server's cold store
Match User $U
    ChrootDirectory $ROOT
    ForceCommand internal-sftp -u 077
    AuthorizedKeysFile $KEYS
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTTY no
    PermitTunnel no
RULE
  install -d "$DROP"; install -m 644 "$tmp" "$RULE"; rm -f "$tmp"
  if ! $CHECK; then rm -f "$RULE"; echo "the sshd configuration did not pass its check; the rule was removed and nothing was reloaded" >&2; exit 1; fi
  $RELOAD; echo "ready: account $U, folder $ROOT/data, sftp only, chrooted"; df -h "$ROOT/data" | tail -1 | awk '{print "free on that disk: "$4" of "$2}';;
add-key) add_key "$@"; ;;
remove-key)
  [ -n "${1:-}" ] || { echo "need a SHA256: fingerprint" >&2; exit 2; }; [ -f "$KEYS" ] || { echo "no keys file"; exit 0; }
  tmp=$(mktemp); n=0; total=$(grep -c . "$KEYS" || true)
  while IFS= read -r line; do fp=$(echo "$line" | awk '{print $2" "$3}' | ssh-keygen -lf - 2>/dev/null | awk '{print $2}'); if [ "$fp" = "$1" ]; then n=$((n+1)); else echo "$line" >> "$tmp"; fi; done < "$KEYS"
  if [ "$n" -gt 0 ] && [ ! -s "$tmp" ]; then rm -f "$tmp"; echo "refusing: that would leave no key at all (use 'remove' to remove the account)" >&2; exit 1; fi
  install -m 644 -o root -g root "$tmp" "$KEYS"; rm -f "$tmp"; echo "removed $n key(s) of $total";;
list-keys) [ -f "$KEYS" ] && while IFS= read -r line; do echo "$line" | awk '{print $2" "$3}' | ssh-keygen -lf - | awk '{print $2}'; echo "$line" | grep -o 'from="[^"]*"'; done < "$KEYS" || echo "no keys";;
remove)
  rm -f "$RULE" "$KEYS"; $CHECK && $RELOAD; id "$U" >/dev/null 2>&1 && userdel "$U"; echo "account, rule and keys removed; $ROOT/data is left in place (delete it when you are sure)";;
*) sed -n '2,14p' "$0"; exit 2;;
esac
