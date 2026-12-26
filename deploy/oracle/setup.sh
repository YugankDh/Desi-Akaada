#!/usr/bin/env bash
# DesiAkhaada — one-time Oracle Cloud (Ubuntu) server setup.
#
# Run this ON the Oracle VM (see README-ORACLE.md for the full walkthrough):
#
#   git clone https://github.com/YOURNAME/desiakhaada.git ~/desiakhaada
#   cd ~/desiakhaada
#   sudo DOMAIN=your-domain.example ALLOWED_ORIGINS=https://YOURNAME.github.io bash deploy/oracle/setup.sh
#
# It installs Node 22 + Caddy, creates a locked-down service user, installs
# the systemd service + HTTPS reverse proxy, and opens the firewall.
# Safe to re-run: it pulls the latest code and rewrites configs.
set -euo pipefail

APP_USER="${APP_USER:-desiakhaada}"
INSTALL_DIR="${INSTALL_DIR:-/opt/desiakhaada}"
REPO_DIR="${INSTALL_DIR}/repo"
ENV_FILE="/etc/desiakhaada.env"
SERVICE_FILE="/etc/systemd/system/desiakhaada.service"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

if [[ $EUID -ne 0 ]]; then
  echo "Please run with sudo:  sudo DOMAIN=... ALLOWED_ORIGINS=... bash deploy/oracle/setup.sh" >&2
  exit 1
fi

# --- prompts / validation ---------------------------------------------------
if [[ -z "${DOMAIN:-}" ]]; then
  read -r -p "Public domain for the game server (e.g. desiakhaada.example.com): " DOMAIN
fi
if [[ ! "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Invalid DOMAIN: $DOMAIN" >&2
  exit 1
fi
if [[ -z "${ALLOWED_ORIGINS:-}" ]]; then
  read -r -p "Allowed browser origin(s), comma-separated (e.g. https://YOURNAME.github.io): " ALLOWED_ORIGINS
fi
if [[ -z "${ALLOWED_ORIGINS:-}" ]]; then
  echo "ALLOWED_ORIGINS is required (your GitHub Pages origin)." >&2
  exit 1
fi

echo "==> Installing base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git ufw

echo "==> Installing Node.js 22"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//;s/\..*//')" -lt 18 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "    node $(node -v), npm $(npm -v)"

echo "==> Installing Caddy"
if ! command -v caddy >/dev/null 2>&1; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

echo "==> Firewall (ufw): SSH + 80/443 open. Remember the Oracle security list too!"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo "==> Service user"
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
fi
mkdir -p "$INSTALL_DIR"
chown "$APP_USER:$APP_USER" "$INSTALL_DIR"

echo "==> Code into $REPO_DIR"
if [[ -d "$REPO_DIR/.git" ]]; then
  # Running from a checkout inside REPO_DIR already (or a previous install).
  if [[ "$REPO_ROOT" != "$REPO_DIR" ]]; then
    runuser -u "$APP_USER" -- git -C "$REPO_DIR" pull --ff-only || true
  fi
else
  if [[ -z "${GIT_REPO_URL:-}" ]]; then
    if [[ -d "$REPO_ROOT/.git" ]]; then
      cp -a "$REPO_ROOT" "$REPO_DIR.tmp"
      mv "$REPO_DIR.tmp" "$REPO_DIR"
    else
      read -r -p "Git repository URL to clone: " GIT_REPO_URL
      git clone "$GIT_REPO_URL" "$REPO_DIR"
    fi
  else
    git clone "$GIT_REPO_URL" "$REPO_DIR"
  fi
fi
chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"

echo "==> Server dependencies"
cd "$REPO_DIR/server"
runuser -u "$APP_USER" -- env HOME="/home/$APP_USER" npm install --omit=dev

echo "==> Environment file $ENV_FILE"
cat > "$ENV_FILE" <<EOF
PORT=8787
HOST=127.0.0.1
ALLOWED_ORIGINS=$ALLOWED_ORIGINS
MAX_ROOMS=100
MAX_MATCHES=20
EOF
chmod 640 "$ENV_FILE"

echo "==> systemd service"
NODE_BIN="$(command -v node)"
sed "s|__NODE_BIN__|$NODE_BIN|g; s|__REPO_SERVER_DIR__|$REPO_DIR/server|g" \
  "$REPO_DIR/deploy/oracle/desiakhaada.service" > "$SERVICE_FILE"
systemctl daemon-reload
systemctl enable --now desiakhaada
systemctl restart desiakhaada

echo "==> Caddy HTTPS for $DOMAIN"
if [[ -f /etc/caddy/Caddyfile ]]; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%s)"
fi
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	reverse_proxy 127.0.0.1:8787
}
EOF
caddy validate --config /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy

echo "==> Health check (local)"
for i in 1 2 3 4 5; do
  if curl -fsS http://127.0.0.1:8787/health; then break; fi
  sleep 2
done
echo
echo "Done. Now confirm these Oracle-side items:"
echo "  1. DNS: $DOMAIN has an A record pointing at this VM's public IP."
echo "  2. Networking -> Security list allows TCP 80 and 443 from 0.0.0.0/0 (and 22 from your IP)."
echo "  3. In the game repo, set SERVER_URL in src/config.js to: wss://$DOMAIN"
echo "  4. Commit + push (GitHub Pages redeploys), then test: https://$DOMAIN/health"
echo "Logs: journalctl -u desiakhaada -f   |   Update later: sudo bash $REPO_DIR/deploy/oracle/update.sh"
