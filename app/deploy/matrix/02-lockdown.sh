#!/bin/sh
# 02-lockdown.sh: run as admin (sudo) AFTER `ssh admin@<ip>` has been proven to work. Closes root and password logins.
set -eu
sudo sh -c 'printf "PermitRootLogin no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nAllowUsers admin\nMaxAuthTries 3\nX11Forwarding no\n" > /etc/ssh/sshd_config.d/10-foldbase.conf'
sudo sshd -t && sudo systemctl reload ssh
echo "ssh locked down: key login for admin only"
