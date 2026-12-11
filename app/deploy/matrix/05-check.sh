#!/bin/sh
# 05-check.sh: what answers, what must not, and what this machine holds. Read-only. Run on the server.
echo "--- services:"; for s in postgresql matrix-synapse caddy coturn fail2ban matrix-sweep.timer; do printf "%-22s %s\n" $s "$(systemctl is-active $s)"; done
echo "--- memory / swap / disk:"; free -m | awk 'NR==2{print "ram used "$3" of "$2" MB"} NR==3{print "swap used "$3" of "$2" MB"}'; df -h / | awk 'NR==2{print "disk "$3" used of "$2}'
echo "--- listening:"; ss -tulnp 2>/dev/null | awk 'NR>1{print $1, $5}' | sort -u | tr '\n' ';'; echo
echo "--- Synapse locally:"; curl -s -o /dev/null -w "client versions %{http_code}\n" http://127.0.0.1:8008/_matrix/client/versions
echo "--- through the front door (must be 200 / 404 / 404 / 404):"
for p in /_matrix/client/versions /_matrix/federation/v1/version /_synapse/admin/v1/server_version /_matrix/key/v2/server; do printf "%-44s %s\n" $p "$(curl -s -o /dev/null -w '%{http_code}' https://matrix.foldbase.org$p)"; done
echo "--- what the database holds:"; sudo -u postgres psql -d synapse -tAc "select 'users '||count(*) from users; select 'rooms '||count(*) from rooms; select 'events '||count(*) from events;" 2>/dev/null | tr '\n' ' '; echo
echo "--- logs kept:"; journalctl --disk-usage 2>/dev/null | cut -c1-80; ls /var/log/caddy /var/log/matrix-synapse 2>/dev/null | head -3
