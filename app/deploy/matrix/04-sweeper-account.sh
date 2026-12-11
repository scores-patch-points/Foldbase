#!/bin/sh
# 04-sweeper-account.sh: makes the one admin account the nightly cleanup uses, and stores its token where only the cleanup can read it.
# The account's password is made here, used once to get the token, and never stored or printed. Run on the server as admin, once Synapse answers.
set -eu
conf=/etc/matrix-synapse/conf.d/93-registration-secret.yaml; wait_up() { for i in 1 2 3 4 5 6 7 8 9 10 11 12; do curl -s -o /dev/null http://127.0.0.1:8008/_matrix/client/versions && return 0; sleep 3; done; return 1; }
# the secret that lets an admin account be made exists only while this script runs
printf 'registration_shared_secret: "%s"\n' "$(openssl rand -hex 32)" | sudo tee $conf >/dev/null; sudo chown root:matrix-synapse $conf; sudo chmod 640 $conf; sudo systemctl restart matrix-synapse; wait_up
name="sweeper$(openssl rand -hex 4)"; pass=$(openssl rand -hex 24)
sudo register_new_matrix_user -c $conf -u "$name" -p "$pass" -a http://127.0.0.1:8008 >/dev/null
tok=$(curl -s -X POST http://127.0.0.1:8008/_matrix/client/v3/login -H 'content-type: application/json' -d "{\"type\":\"m.login.password\",\"identifier\":{\"type\":\"m.id.user\",\"user\":\"$name\"},\"password\":\"$pass\",\"initial_device_display_name\":\"sweeper\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')
printf '%s' "$tok" | sudo tee /etc/matrix-sweep/token >/dev/null; sudo chown root:matrix-sweep /etc/matrix-sweep/token; sudo chmod 640 /etc/matrix-sweep/token
unset pass tok; sudo rm -f $conf; sudo systemctl restart matrix-synapse; wait_up; sudo systemctl enable --now matrix-sweep.timer >/dev/null 2>&1
echo "cleanup account ready, admin-mint secret removed; timer: $(systemctl list-timers matrix-sweep.timer --no-legend | awk '{print $1, $2}')"
