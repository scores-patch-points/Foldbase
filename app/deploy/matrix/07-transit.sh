#!/bin/sh
# 07-transit.sh: installs the transit-storage rules (foldbase_transit.py) and lets the web server pass the one delivery path. Run as admin. Idempotent.
set -eu; here=$(cd "$(dirname "$0")" && pwd)
sudo install -d -m 755 /usr/local/lib/foldbase; sudo install -m 644 "$here/foldbase_transit.py" /usr/local/lib/foldbase/foldbase_transit.py
sudo install -m 755 "$here/disk-guard.py" /usr/local/sbin/foldbase-disk-guard.py
sudo install -m 644 "$here/foldbase-disk-guard.service" "$here/foldbase-disk-guard.timer" /etc/systemd/system/
sudo install -d -m 755 /etc/systemd/system/matrix-synapse.service.d
printf '[Service]\nEnvironment=PYTHONPATH=/usr/local/lib/foldbase\n' | sudo tee /etc/systemd/system/matrix-synapse.service.d/foldbase-transit.conf >/dev/null
sudo install -m 644 "$here/90-foldbase.yaml" /etc/matrix-synapse/conf.d/90-foldbase.yaml; sudo install -m 644 "$here/95-transit.yaml" /etc/matrix-synapse/conf.d/95-transit.yaml
sudo install -m 644 "$here/Caddyfile" /etc/caddy/Caddyfile; sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
sudo systemctl daemon-reload; sudo systemctl enable --now foldbase-disk-guard.timer >/dev/null 2>&1; sudo systemctl restart matrix-synapse; sudo systemctl restart caddy      # restart, not reload: the web server has its admin socket switched off
for i in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:8008/_matrix/client/versions && echo "synapse is back with the transit rules" && exit 0; sleep 3; done; echo "synapse did not come back: see journalctl -u matrix-synapse" >&2; exit 1
