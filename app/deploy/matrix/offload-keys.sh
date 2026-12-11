#!/bin/sh
# offload-keys: the key lifecycle of the cold store, and of the server's other rotatable secrets. Run as root. Prints no secret.
#   init                       first cold store (needs remote.env, known_hosts, and the remote account made by hyphae-setup.sh)
#   rotate-store               a new key: a new store opens and takes new files; the old one drains (everything expires) and is retired
#   retire EPOCH               close and delete an older store, once Synapse lists nothing held only there
#   rotate-ssh prepare|activate|finish    the key this server uses to reach the remote machine (the remote side needs its admin for two steps)
#   rotate-turn [finish]       the relay secret (both secrets work for an hour, then the old one is dropped)
#   rotate-secrets             Synapse's own signing secrets for tokens and forms
#   rotate-sweeper             the cleanup account's token
#   escrow                     encrypt every store key to the owner's public key, for the owner to keep off this machine
#   housekeeping               what a daily timer runs: finish, retire and rotate whatever is older than rotate_days (policy.json)
#   status                     what exists, how old each key is, what is mounted
# Every removal below names its folder from a literal absolute path, so an empty variable can never reach the root of anything.
set -eu
D=/etc/foldbase-offload; P=/etc/foldbase-offload/private; MNT=/srv/offload; SYN=/etc/matrix-synapse/conf.d; JOB=/usr/local/sbin/foldbase-offload.py
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 2; }
. "$D/remote.env"
now() { date +%s; }
age_days() { [ -e "$1" ] && echo $(( ($(now) - $(stat -c %Y "$1")) / 86400 )) || echo -; }
rotate_days() { python3 -c "import json,os;print(json.load(open('$D/policy.json')).get('rotate_days',90) if os.path.exists('$D/policy.json') else 90)"; }
sftp_run() { key=$1; shift; printf '%s\n' "$@" | sftp -b - -P "$COLD_PORT" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$D/known_hosts" -o ConnectTimeout=10 -i "$key" "$COLD_USER@$COLD_HOST" >/dev/null; }
valid_epoch() { case "$1" in e[0-9]|e[0-9][0-9]|e[0-9][0-9][0-9]) ;; *) echo "bad store name: $1" >&2; exit 2;; esac; }
current() { head -n1 "$D/epochs"; }

write_conf() {   # offload.json for the job and the media providers for Synapse, both from the list of stores (current first)
  python3 - "$D" "$MNT" "$SYN" <<'PY'
import json, os, sys
D, MNT, SYN = sys.argv[1:4]
eps = [l.strip() for l in open(D + "/epochs") if l.strip()]
pol = {"hot_hours": 24, "max_bytes": 500 * 10**9, "reserve_bytes": 5 * 2**30, "keep_backups": 3, "rotate_days": 90}      # the owner's numbers (500 GB pool: the owner, 2026-12-11); the rest are typed gaps, none measured
pf = D + "/policy.json"
if os.path.exists(pf): pol.update(json.load(open(pf)))
else: json.dump(pol, open(pf, "w"), indent=1)
cfg = {k: v for k, v in pol.items() if k != "rotate_days"}; cfg.update(local="/var/lib/matrix-synapse/media", cold=[MNT + "/" + e for e in eps], secrets=["/etc/matrix-synapse"], flag="/var/lib/matrix-synapse/transit-full")
json.dump(cfg, open(D + "/offload.json", "w"), indent=1)
y = "media_storage_providers:\n"
for i, e in enumerate(eps):
    y += "  - module: file_system\n    store_local: %s\n    store_synchronous: false\n    store_remote: false\n    config:\n      directory: %s/%s/media\n" % ("true" if i == 0 else "false", MNT, e)
open(SYN + "/94-offload.yaml", "w").write(y)
PY
  chmod 644 "$D/offload.json" "$SYN/94-offload.yaml"
}

abandon_epoch() {   # undo a half-made store (literal paths only)
  e=$1; valid_epoch "$e"
  systemctl disable --now "foldbase-gocryptfs@$e.service" "foldbase-sshfs@$e.service" >/dev/null 2>&1 || true
  umount -l /srv/offload/"$e" 2>/dev/null || true; umount -l /srv/offload/cipher-"$e" 2>/dev/null || true
  chattr -i /srv/offload/"$e" /srv/offload/cipher-"$e" 2>/dev/null || true; rmdir /srv/offload/"$e" /srv/offload/cipher-"$e" 2>/dev/null || true
  shred -u /etc/foldbase-offload/private/"$e".pass 2>/dev/null || rm -f /etc/foldbase-offload/private/"$e".pass
}

make_epoch() {
  e=$1; valid_epoch "$e"; pf=$P/$e.pass
  [ ! -e "$pf" ] || { echo "$e already exists" >&2; exit 1; }
  sftp_run "$P/ssh/id_ed25519" "-mkdir /data/$e" || { echo "this server's key does not open the remote machine (nothing was created); check remote.env, known_hosts and hyphae-setup.sh" >&2; exit 1; }
  (umask 077; head -c 48 /dev/urandom | base64 -w0 > "$pf")
  install -d -m 755 "$MNT/cipher-$e" "$MNT/$e"; chattr +i "$MNT/cipher-$e" "$MNT/$e"      # while nothing is mounted here, nothing can be written here (the local disk is never filled by mistake)
  systemctl start "foldbase-sshfs@$e.service" || { abandon_epoch "$e"; echo "the remote folder could not be mounted; undone" >&2; exit 1; }
  gocryptfs -init -q -passfile "$pf" "$MNT/cipher-$e" >/dev/null || { abandon_epoch "$e"; echo "could not make the encrypted store; undone" >&2; exit 1; }
  systemctl enable --now "foldbase-gocryptfs@$e.service" >/dev/null 2>&1; systemctl enable "foldbase-sshfs@$e.service" >/dev/null 2>&1
  [ -d "$MNT/$e" ] && mountpoint -q "$MNT/$e" || { abandon_epoch "$e"; echo "the encrypted store did not open; undone" >&2; exit 1; }
  touch "$MNT/$e/.foldbase-offload"; install -d -m 755 -o matrix-synapse -g matrix-synapse "$MNT/$e/media" "$MNT/$e/backups"
}

escrow() {
  [ -s "$D/escrow.pub" ] || { echo "no escrow.pub (the owner's public key) in $D: store keys exist only on this machine until one is added" >&2; return 0; }
  install -d -m 700 "$P/escrow"
  for e in $(cat "$D/epochs"); do age -R "$D/escrow.pub" -o "$P/escrow/$e.age" "$P/$e.pass"; done
  echo "encrypted copies are in $P/escrow: only the owner's private key opens them; fetch them and keep them off this machine"
}

restart_synapse() { systemctl restart matrix-synapse; }

retire() {
  e=$1; valid_epoch "$e"; grep -qx "$e" "$D/epochs" || { echo "no such store: $e" >&2; return 1; }
  [ "$e" != "$(current)" ] || { echo "$e is the current store: rotate first" >&2; return 1; }
  ls "$MNT/$(current)"/backups/matrix-*.tar >/dev/null 2>&1 || { echo "not retiring $e: the current store holds no backup yet (systemctl start foldbase-offload)" >&2; return 1; }
  n=$(runuser -u matrix-synapse -- python3 -I "$JOB" "$D/offload.json" --live-in "$MNT/$e") || { echo "not retiring $e: could not count ($n)" >&2; return 1; }
  [ "$n" = 0 ] || { echo "not retiring $e: Synapse still lists $n upload(s) held only there; they expire or are delivered on their own" >&2; return 1; }
  grep -vx "$e" "$D/epochs" > "$D/epochs.new"; mv "$D/epochs.new" "$D/epochs"; write_conf; restart_synapse
  rm -rf /srv/offload/cipher-"$e"/*      # the ciphertext on the remote machine, key file included
  systemctl disable --now "foldbase-gocryptfs@$e.service" "foldbase-sshfs@$e.service" >/dev/null 2>&1 || true
  umount -l /srv/offload/"$e" 2>/dev/null || true; umount -l /srv/offload/cipher-"$e" 2>/dev/null || true
  chattr -i /srv/offload/"$e" /srv/offload/cipher-"$e"; rmdir /srv/offload/"$e" /srv/offload/cipher-"$e"
  sftp_run "$P/ssh/id_ed25519" "-rmdir /data/$e" || true
  shred -u /etc/foldbase-offload/private/"$e".pass 2>/dev/null || rm -f /etc/foldbase-offload/private/"$e".pass; rm -f /etc/foldbase-offload/private/escrow/"$e".age
  echo "retired $e: its key and its ciphertext are gone"
}

rotate_store() {
  last=$(sed 's/^e//' "$D/epochs" | sort -n | tail -n1); new=e$((last + 1)); make_epoch "$new"
  { echo "$new"; cat "$D/epochs"; } > "$D/epochs.new"; mv "$D/epochs.new" "$D/epochs"; write_conf; restart_synapse
  systemctl start --no-block foldbase-offload.service; escrow
  echo "new store $new is current; $(tail -n +2 "$D/epochs" | tr '\n' ' ')stay readable until their uploads are delivered or expire, then: offload-keys retire <name> (housekeeping does it)"
}

rotate_ssh() {
  case "${1:-}" in
  prepare) rm -f /etc/foldbase-offload/private/ssh/id_ed25519.new /etc/foldbase-offload/private/ssh/id_ed25519.new.pub; ssh-keygen -q -t ed25519 -N '' -C "foldbase-offload-$(date +%Y%m%d)" -f "$P/ssh/id_ed25519.new"; cp "$P/ssh/id_ed25519.new.pub" "$D/new-key.pub"
    echo "new public key: $D/new-key.pub"; echo "on the remote machine, as root:  hyphae-setup.sh add-key <that file> <this server's public address>"; echo "then here:  offload-keys rotate-ssh activate";;
  activate) [ -e "$P/ssh/id_ed25519.new" ] || { echo "run prepare first" >&2; exit 1; }
    sftp_run "$P/ssh/id_ed25519.new" "ls /data" || { echo "the remote machine does not accept the new key yet; nothing changed" >&2; exit 1; }
    fp=$(ssh-keygen -lf "$P/ssh/id_ed25519.pub" | awk '{print $2}')
    mv "$P/ssh/id_ed25519" "$P/ssh/id_ed25519.old"; mv "$P/ssh/id_ed25519.pub" "$P/ssh/id_ed25519.old.pub"; mv "$P/ssh/id_ed25519.new" "$P/ssh/id_ed25519"; mv "$P/ssh/id_ed25519.new.pub" "$P/ssh/id_ed25519.pub"; rm -f /etc/foldbase-offload/new-key.pub
    for e in $(cat "$D/epochs"); do systemctl restart "foldbase-sshfs@$e.service"; systemctl restart "foldbase-gocryptfs@$e.service"; done
    for e in $(cat "$D/epochs"); do [ -f "$MNT/$e/.foldbase-offload" ] || { echo "a store did not come back with the new key: $e" >&2; exit 1; }; done
    echo "now using the new key; every store is mounted again"; echo "on the remote machine, as root:  hyphae-setup.sh remove-key $fp"; echo "then here:  offload-keys rotate-ssh finish";;
  finish) shred -u /etc/foldbase-offload/private/ssh/id_ed25519.old 2>/dev/null || rm -f /etc/foldbase-offload/private/ssh/id_ed25519.old; rm -f /etc/foldbase-offload/private/ssh/id_ed25519.old.pub; echo "old key deleted here";;
  *) echo "rotate-ssh prepare|activate|finish" >&2; exit 2;;
  esac
}

rotate_turn() {
  if [ "${1:-}" = finish ]; then
    at=$(cat "$D/turn-rotated-at" 2>/dev/null || echo 0)
    [ $(( $(now) - at )) -ge 3700 ] || [ "${2:-}" = --force ] || { echo "too soon: credentials made with the old secret can live for an hour" >&2; return 1; }
    cur=$(grep -o '"[0-9a-f]*"' "$SYN/91-turn-secret.yaml" | tr -d '"'); sed -i '/^static-auth-secret=/d' /etc/turnserver.conf; echo "static-auth-secret=$cur" >> /etc/turnserver.conf
    systemctl restart coturn; rm -f /etc/foldbase-offload/turn-rotated-at; echo "the old relay secret is gone"; return 0
  fi
  old=$(grep -o '"[0-9a-f]*"' "$SYN/91-turn-secret.yaml" | tr -d '"'); new=$(openssl rand -hex 32)
  (umask 027; printf 'turn_shared_secret: "%s"\n' "$new" > "$SYN/91-turn-secret.yaml"); chown root:matrix-synapse "$SYN/91-turn-secret.yaml"
  sed -i '/^static-auth-secret=/d' /etc/turnserver.conf; printf 'static-auth-secret=%s\nstatic-auth-secret=%s\n' "$new" "$old" >> /etc/turnserver.conf
  systemctl restart coturn; restart_synapse; now > "$D/turn-rotated-at"; echo "new relay secret in use; the old one still works for an hour; then: offload-keys rotate-turn finish"
}

rotate_secrets() {
  (umask 027; printf 'macaroon_secret_key: "%s"\nform_secret: "%s"\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$SYN/92-secrets.yaml"); chown root:matrix-synapse "$SYN/92-secrets.yaml"
  restart_synapse; echo "Synapse's token and form secrets replaced"
}

rotate_sweeper() {
  # Synapse will not let an admin token make a token for the same account, so: set a random password, log in once for a fresh token, then set another random
  # password nobody knows (never stored, never printed), and sign the old token out. Sent over standard input so it never appears in a process list.
  old=$(cat /etc/matrix-sweep/token); api=http://127.0.0.1:8008
  me=$(curl -s -H "Authorization: Bearer $old" "$api/_matrix/client/v3/account/whoami" | python3 -c 'import sys,json;print(json.load(sys.stdin)["user_id"])' 2>/dev/null) || { echo "the cleanup account's token is not accepted" >&2; return 1; }
  uid=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$me"); local_part=${me#@}; local_part=${local_part%%:*}
  set_password() { printf '{"password":"%s","logout_devices":false}' "$2" | curl -s -o /dev/null -w '%{http_code}' -X PUT -H "Authorization: Bearer $1" -H 'content-type: application/json' --data-binary @- "$api/_synapse/admin/v2/users/$uid"; }
  pw=$(openssl rand -hex 24); [ "$(set_password "$old" "$pw")" = 200 ] || { echo "could not prepare a new login; nothing changed" >&2; return 1; }
  new=$(printf '{"type":"m.login.password","identifier":{"type":"m.id.user","user":"%s"},"password":"%s","initial_device_display_name":"cleanup"}' "$local_part" "$pw" | curl -s -X POST -H 'content-type: application/json' --data-binary @- "$api/_matrix/client/v3/login" | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])' 2>/dev/null) || { echo "could not log in for a new token; nothing changed" >&2; return 1; }
  set_password "$new" "$(openssl rand -hex 24)" >/dev/null; pw=
  [ "$(curl -s -H "Authorization: Bearer $new" "$api/_matrix/client/v3/account/whoami" | python3 -c 'import sys,json;print(json.load(sys.stdin)["user_id"])' 2>/dev/null)" = "$me" ] || { echo "the new token does not work; the old one is still in place" >&2; return 1; }
  (umask 027; printf '%s' "$new" > /etc/matrix-sweep/token.new); chown root:matrix-sweep /etc/matrix-sweep/token.new; mv /etc/matrix-sweep/token.new /etc/matrix-sweep/token
  curl -s -o /dev/null -X POST -H "Authorization: Bearer $old" "$api/_matrix/client/v3/logout"; echo "the cleanup account has a new token and no known password; the old token is signed out"
}

housekeeping() {
  days=$(rotate_days)
  [ -f "$D/turn-rotated-at" ] && rotate_turn finish || true
  for e in $(tail -n +2 "$D/epochs"); do retire "$e" || true; done
  [ "$(age_days "$P/$(current).pass")" -lt "$days" ] || { echo "store key older than $days days: rotating"; rotate_store; }
  [ "$(age_days "$SYN/91-turn-secret.yaml")" -lt "$days" ] || { echo "relay secret older than $days days: rotating"; rotate_turn; }
  [ "$(age_days "$SYN/92-secrets.yaml")" -lt "$days" ] || rotate_secrets
  [ "$(age_days /etc/matrix-sweep/token)" -lt "$days" ] || rotate_sweeper
  [ "$(age_days "$P/ssh/id_ed25519")" -lt "$days" ] || echo "the SSH key to the remote machine is older than $days days: it needs the remote administrator (offload-keys rotate-ssh prepare)"
  echo "housekeeping done"
}

status() {
  echo "stores (current first):"; for e in $(cat "$D/epochs" 2>/dev/null); do
    m=no; [ -f "$MNT/$e/.foldbase-offload" ] && m=mounted
    echo "  $e  $m  key age $(age_days "$P/$e.pass") d  files $(find "$MNT/$e/media" -type f 2>/dev/null | wc -l)  backups $(ls "$MNT/$e/backups" 2>/dev/null | wc -l)"; done
  echo "ssh key to the remote machine: $(ssh-keygen -lf "$P/ssh/id_ed25519.pub" 2>/dev/null | awk '{print $2}'), age $(age_days "$P/ssh/id_ed25519") d"
  echo "relay secret age $(age_days "$SYN/91-turn-secret.yaml") d$([ -f "$D/turn-rotated-at" ] && echo ' (old one still accepted: run rotate-turn finish)')"
  echo "synapse secrets age $(age_days "$SYN/92-secrets.yaml") d; cleanup token age $(age_days /etc/matrix-sweep/token) d; rotate after $(rotate_days) d (policy.json)"
  [ -e /var/lib/matrix-synapse/transit-full ] && echo "TRANSIT IS FULL: new uploads are refused until space frees up" || echo "transit has room"
}

cmd=${1:-}; [ $# -gt 0 ] && shift
case "$cmd" in
init) [ ! -s "$D/epochs" ] || { echo "already initialised" >&2; exit 1; }; [ -s "$D/known_hosts" ] || { echo "$D/known_hosts is missing: copy the remote machine's host key from a machine you trust" >&2; exit 1; }
  make_epoch e1; echo e1 > "$D/epochs"; write_conf; restart_synapse; escrow; systemctl enable --now foldbase-offload.timer foldbase-offload-keys.timer >/dev/null 2>&1; systemctl start --no-block foldbase-offload.service; echo "cold store e1 is up";;
rotate-store) rotate_store;; retire) retire "${1:?store name}";; rotate-ssh) rotate_ssh "${1:-}";; rotate-turn) rotate_turn "$@";; rotate-secrets) rotate_secrets;; rotate-sweeper) rotate_sweeper;;
escrow) escrow;; housekeeping) housekeeping;; status) status;;
*) sed -n '2,15p' "$0"; exit 2;;
esac
