#!/bin/sh
# 01-base.sh: first hardening of a fresh Debian 13 server. Run once as root (ssh root@<ip> 'sh -s' < 01-base.sh).
# Leaves root's key login working; 02-lockdown.sh closes it after an `admin` login has been proven.
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get -y -qq full-upgrade
apt-get -y -qq install unattended-upgrades fail2ban curl ca-certificates gnupg sudo python3 python3-venv
# swap: a small server must not be killed for one busy moment (swappiness low: used only when needed)
if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && echo '/swapfile none swap sw 0 0' >> /etc/fstab && swapon -a; fi
printf 'vm.swappiness=10\n' > /etc/sysctl.d/90-foldbase.conf; sysctl -q --system
# logs stay in memory and for a day: this server should not keep a trail (see README.md, "What it keeps")
mkdir -p /etc/systemd/journald.conf.d; printf '[Journal]\nStorage=volatile\nRuntimeMaxUse=30M\nMaxRetentionSec=1day\n' > /etc/systemd/journald.conf.d/foldbase.conf; systemctl restart systemd-journald
# an admin account that uses the same key as root; root is closed later
id admin >/dev/null 2>&1 || adduser --disabled-password --gecos '' admin >/dev/null
usermod -aG sudo admin
install -d -m 700 -o admin -g admin /home/admin/.ssh; cp /root/.ssh/authorized_keys /home/admin/.ssh/authorized_keys; chown admin:admin /home/admin/.ssh/authorized_keys; chmod 600 /home/admin/.ssh/authorized_keys
printf 'admin ALL=(ALL) NOPASSWD:ALL\n' > /etc/sudoers.d/90-admin; chmod 440 /etc/sudoers.d/90-admin
# security updates install themselves, and the server restarts at 04:30 UTC when one needs it
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "04:30";\nUnattended-Upgrade::Remove-Unused-Dependencies "true";\n' > /etc/apt/apt.conf.d/52foldbase
# repeated failed logins are shut out for an hour
mkdir -p /etc/fail2ban/jail.d; printf '[DEFAULT]\nbantime = 1h\nfindtime = 10m\nmaxretry = 4\nbackend = systemd\n\n[sshd]\nenabled = true\n' > /etc/fail2ban/jail.d/foldbase.local; systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban
echo "base done: $(. /etc/os-release; echo "$PRETTY_NAME"), swap $(free -m | awk '/Swap/{print $2}') MB"
