#!/bin/sh
# 06-offload.sh: installs the encrypted cold-store transport, the offload job and the key tools on the Matrix server. Run as admin (uses sudo). Idempotent.
# It starts nothing that talks to the remote machine. For that: the remote account must exist (hyphae-setup.sh), the remote machine's host key must be in
# /etc/foldbase-offload/known_hosts (copied from a machine you trust, never fetched here), and /etc/foldbase-offload/remote.env must say where it is:
#   COLD_HOST=...  COLD_PORT=22  COLD_USER=foldbase-offload
# Then:  sudo offload-keys init
set -eu; here=$(cd "$(dirname "$0")" && pwd)
sudo apt-get -y -qq install sshfs gocryptfs fuse3 age python3 postgresql-client >/dev/null
grep -q '^user_allow_other' /etc/fuse.conf 2>/dev/null || echo user_allow_other | sudo tee -a /etc/fuse.conf >/dev/null
sudo install -d -m 755 /etc/foldbase-offload /srv/offload; sudo install -d -m 700 /etc/foldbase-offload/private /etc/foldbase-offload/private/ssh
sudo test -f /etc/foldbase-offload/private/ssh/id_ed25519 || sudo ssh-keygen -q -t ed25519 -N '' -C foldbase-offload -f /etc/foldbase-offload/private/ssh/id_ed25519
sudo install -m 755 "$here/offload.py" /usr/local/sbin/foldbase-offload.py
sudo install -m 755 "$here/offload-keys.sh" /usr/local/sbin/offload-keys
for u in foldbase-sshfs@.service foldbase-gocryptfs@.service foldbase-offload.service foldbase-offload.timer foldbase-offload-keys.service foldbase-offload-keys.timer; do sudo install -m 644 "$here/$u" /etc/systemd/system/; done
sudo systemctl daemon-reload
printf 'SYNAPSE_UID=%s\nSYNAPSE_GID=%s\n' "$(id -u matrix-synapse)" "$(id -g matrix-synapse)" | sudo tee /etc/foldbase-offload/ids.env >/dev/null      # the owner the mount shows files as, so Synapse can write to what it sees
echo "installed. public key for the remote machine: /etc/foldbase-offload/private/ssh/id_ed25519.pub"
