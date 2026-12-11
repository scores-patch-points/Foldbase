#!/bin/sh
# 03-install.sh: PostgreSQL, Synapse (Element's package source), Caddy, coturn and the nightly cleanup, from the files next to this script.
# Run on the server as admin, from this folder: sh 03-install.sh   (DNS for matrix.foldbase.org must already point here, or Caddy cannot get its certificate).
set -eu
here=$(cd "$(dirname "$0")" && pwd); export DEBIAN_FRONTEND=noninteractive; SN=foldbase.org
sudo apt-get update -qq
# ---- PostgreSQL ----
sudo apt-get -y -qq install postgresql
pgv=$(ls /etc/postgresql | sort -n | tail -1)
printf "shared_buffers = 128MB\neffective_cache_size = 512MB\nwork_mem = 4MB\nmaintenance_work_mem = 32MB\nmax_connections = 30\nlog_min_messages = warning\nlog_connections = off\nlog_disconnections = off\nlog_statement = 'none'\n" | sudo tee /etc/postgresql/$pgv/main/conf.d/foldbase.conf >/dev/null
sudo systemctl restart postgresql
sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='matrix-synapse'" | grep -q 1 || sudo -u postgres createuser matrix-synapse
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='synapse'" | grep -q 1 || sudo -u postgres createdb --encoding=UTF8 --locale=C --template=template0 --owner=matrix-synapse synapse
# ---- Synapse, from packages.matrix.org (Element's signed package source) ----
if [ ! -f /usr/share/keyrings/matrix-org-archive-keyring.gpg ]; then sudo curl -fsSL -o /usr/share/keyrings/matrix-org-archive-keyring.gpg https://packages.matrix.org/debian/matrix-org-archive-keyring.gpg; fi
echo "deb [signed-by=/usr/share/keyrings/matrix-org-archive-keyring.gpg] https://packages.matrix.org/debian/ $(. /etc/os-release; echo $VERSION_CODENAME) main" | sudo tee /etc/apt/sources.list.d/matrix-org.list >/dev/null
sudo apt-get update -qq
printf "matrix-synapse-py3 matrix-synapse/server-name string $SN\nmatrix-synapse-py3 matrix-synapse/report-stats boolean false\n" | sudo debconf-set-selections
sudo apt-get -y -qq install matrix-synapse-py3
sudo install -m 644 "$here/90-foldbase.yaml" /etc/matrix-synapse/conf.d/90-foldbase.yaml; sudo install -m 644 "$here/log-foldbase.yaml" /etc/matrix-synapse/log-foldbase.yaml
# ---- one secret shared by Synapse and coturn (never printed) ----
if [ ! -f /etc/matrix-synapse/conf.d/91-turn-secret.yaml ]; then s=$(openssl rand -hex 32); printf "turn_shared_secret: \"%s\"\n" "$s" | sudo tee /etc/matrix-synapse/conf.d/91-turn-secret.yaml >/dev/null; sudo chown root:matrix-synapse /etc/matrix-synapse/conf.d/91-turn-secret.yaml; sudo chmod 640 /etc/matrix-synapse/conf.d/91-turn-secret.yaml; fi
# Synapse's own secrets, made here once and never printed (the admin-mint secret is NOT here: 04-sweeper-account.sh makes it for a minute and removes it)
if [ ! -f /etc/matrix-synapse/conf.d/92-secrets.yaml ]; then printf "macaroon_secret_key: \"%s\"\nform_secret: \"%s\"\n" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" | sudo tee /etc/matrix-synapse/conf.d/92-secrets.yaml >/dev/null; sudo chown root:matrix-synapse /etc/matrix-synapse/conf.d/92-secrets.yaml; sudo chmod 640 /etc/matrix-synapse/conf.d/92-secrets.yaml; fi
sudo systemctl enable matrix-synapse >/dev/null 2>&1; sudo systemctl restart matrix-synapse
# ---- Caddy (TLS and the narrow front door) ----
sudo apt-get -y -qq install caddy
sudo install -m 644 "$here/Caddyfile" /etc/caddy/Caddyfile; sudo caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { echo "Caddyfile did not validate"; exit 1; }; sudo systemctl enable caddy >/dev/null 2>&1; sudo systemctl restart caddy
# ---- coturn (TURN relay) ----
sudo apt-get -y -qq install coturn
secret=$(sudo grep -o '"[0-9a-f]*"' /etc/matrix-synapse/conf.d/91-turn-secret.yaml | tr -d '"')
sed "s/@SECRET@/$secret/" "$here/turnserver.conf.tmpl" | sudo tee /etc/turnserver.conf >/dev/null; sudo chown root:turnserver /etc/turnserver.conf; sudo chmod 640 /etc/turnserver.conf
sudo systemctl enable coturn >/dev/null 2>&1; sudo systemctl restart coturn
# ---- the nightly cleanup: its own account, an admin token only it can read, a timer ----
id matrix-sweep >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin matrix-sweep
sudo install -d -m 755 /opt/matrix-sweep /etc/matrix-sweep; sudo install -m 755 "$here/sweep.py" /opt/matrix-sweep/sweep.py; sudo install -m 644 "$here/sweep.json" /etc/matrix-sweep/sweep.json
sudo install -m 644 "$here/matrix-sweep.service" /etc/systemd/system/matrix-sweep.service; sudo install -m 644 "$here/matrix-sweep.timer" /etc/systemd/system/matrix-sweep.timer; sudo systemctl daemon-reload
echo "installed. next: sh 04-sweeper-account.sh (once Synapse answers), then check with sh 05-check.sh"
