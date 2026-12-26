#!/usr/bin/env bash
# DesiAkhaada — update the Oracle server to the latest GitHub code and restart it.
# Run ON the VM:  sudo bash /opt/desiakhaada/repo/deploy/oracle/update.sh
set -euo pipefail

REPO_DIR="${REPO_DIR:-/opt/desiakhaada/repo}"
APP_USER="${APP_USER:-desiakhaada}"

if [[ $EUID -ne 0 ]]; then
  echo "Please run with sudo." >&2
  exit 1
fi

cd "$REPO_DIR"
runuser -u "$APP_USER" -- git pull --ff-only
cd server
runuser -u "$APP_USER" -- env HOME="/home/$APP_USER" npm install --omit=dev
systemctl restart desiakhaada
sleep 2
curl -fsS http://127.0.0.1:8787/health
echo
echo "Server updated and restarted."
