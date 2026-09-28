#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# Runs from inside an already-extracted release (see bootstrap.sh, which
# downloads the release and calls this script). Not meant to be run
# standalone/manually unless you've already extracted a release tarball
# yourself and are running this from inside it.
# ---------------------------------------------------------------------------

SOURCE_DIR="${NMS_SOURCE_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
RELEASE_TAG="${NMS_RELEASE_TAG:-unknown}"
INSTALL_DIR="/opt/nms"
SERVICE_USER="nms"
APP_PORT="8081"

if [[ $EUID -ne 0 ]]; then
    echo "Run this as root." >&2
    exit 1
fi

if ! command -v apt-get >/dev/null 2>&1; then
    echo "This installer only supports Ubuntu/Debian (apt-based systems)." >&2
    exit 1
fi

echo "== NMS installer (${RELEASE_TAG}) =="
echo

read -rp "Domain name for this install (e.g. nms.yourisp.net): " DOMAIN
if [[ -z "$DOMAIN" ]]; then
    echo "A domain is required -- Caddy needs it to issue an HTTPS certificate." >&2
    exit 1
fi

read -rp "Port for the API [4001]: " API_PORT
API_PORT="${API_PORT:-4001}"

if ! [[ "$API_PORT" =~ ^[0-9]+$ ]]; then
    echo "Port must be a number." >&2
    exit 1
fi

echo
echo "-- Installing system packages --"
apt-get update -y
apt-get install -y curl gnupg ca-certificates lsb-release openssl

echo
echo "-- Installing Node.js (LTS) --"
if ! command -v node >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_lts.x | bash -
    apt-get install -y nodejs
else
    echo "Node already installed: $(node -v)"
fi

echo
echo "-- Installing PostgreSQL --"
apt-get install -y postgresql postgresql-contrib

echo
echo "-- Installing Caddy (automatic HTTPS) --"
if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https

    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
        | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg

    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
        | tee /etc/apt/sources.list.d/caddy-stable.list

    apt-get update -y
    apt-get install -y caddy
else
    echo "Caddy already installed."
fi

echo
echo "-- Creating service user --"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system --home "$INSTALL_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi

echo
echo "-- Installing app files to ${INSTALL_DIR} --"
mkdir -p "$INSTALL_DIR"
cp -r "$SOURCE_DIR"/. "$INSTALL_DIR"/
echo "$RELEASE_TAG" > "$INSTALL_DIR/VERSION"

echo
echo "-- Installing app dependencies --"
cd "$INSTALL_DIR"
npm ci --omit=dev

echo
echo "-- Installing API dependencies --"
cd "$INSTALL_DIR/api"
npm ci --omit=dev
cd "$INSTALL_DIR"

echo
echo "-- Setting up the database --"
DB_NAME="nms"
DB_USER="nms"
DB_PASSWORD=$(openssl rand -hex 24)

sudo -u postgres psql -tc \
    "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" |
    grep -q 1 ||
    sudo -u postgres psql \
        -c "CREATE ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASSWORD}';"

sudo -u postgres psql -tc \
    "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" |
    grep -q 1 ||
    sudo -u postgres psql \
        -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"

sudo -u nms psql -d "$DB_NAME" \
    -f "$INSTALL_DIR/src/db/schema.sql"

echo
echo "-- Generating secrets and .env.production --"
CREDENTIAL_ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
INTERNAL_API_KEY=$(openssl rand -hex 32)
OLT_LIST_JSON_PATH="${INSTALL_DIR}/src/data/oltlist.json"

VAPID_KEYS=$(npx --yes web-push generate-vapid-keys --json)

VAPID_PUBLIC_KEY=$(echo "$VAPID_KEYS" |
    node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>console.log(JSON.parse(d).publicKey))")

VAPID_PRIVATE_KEY=$(echo "$VAPID_KEYS" |
    node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>console.log(JSON.parse(d).privateKey))")

cat > "$INSTALL_DIR/.env.production" <<EOF
NODE_ENV=production

DB_HOST=localhost
DB_PORT=5432
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}

CREDENTIAL_ENCRYPTION_KEY=${CREDENTIAL_ENCRYPTION_KEY}

VAPID_PUBLIC_KEY=${VAPID_PUBLIC_KEY}
VAPID_PRIVATE_KEY=${VAPID_PRIVATE_KEY}
VAPID_SUBJECT=mailto:admin@${DOMAIN}

FCM_SERVICE_ACCOUNT_JSON=

NMS_DOMAIN=${DOMAIN}
NMS_REPO_OWNER=${NMS_REPO_OWNER:-}
NMS_REPO_NAME=${NMS_REPO_NAME:-nms}

API_PORT=${API_PORT}
INTERNAL_API_KEY=${INTERNAL_API_KEY}
OLT_LIST_JSON_PATH=${OLT_LIST_JSON_PATH}
EOF

chown -R "$SERVICE_USER":"$SERVICE_USER" "$INSTALL_DIR"
chmod 600 "$INSTALL_DIR/.env.production"

echo
echo "-- Setting up systemd service --"
sed "s|__INSTALL_DIR__|${INSTALL_DIR}|g; s|__SERVICE_USER__|${SERVICE_USER}|g" \
    "$INSTALL_DIR/installer/systemd/nms.service" \
    > /etc/systemd/system/nms.service

sed "s|__INSTALL_DIR__|${INSTALL_DIR}|g; s|__SERVICE_USER__|${SERVICE_USER}|g" \
    "$INSTALL_DIR/installer/systemd/nms-api.service" \
    > /etc/systemd/system/nms-api.service

systemctl daemon-reload
systemctl enable nms
systemctl enable nms-api
systemctl restart nms
systemctl restart nms-api

echo
echo "-- Setting up Caddy reverse proxy --"
sed "s|__DOMAIN__|${DOMAIN}|g; s|__APP_PORT__|${APP_PORT}|g" \
    "$INSTALL_DIR/installer/proxy/Caddyfile.template" \
    > /etc/caddy/Caddyfile

systemctl restart caddy

echo
echo "-- Installing the nms CLI --"
install -m 755 "$INSTALL_DIR/installer/bin/nms" /usr/local/bin/nms

echo
echo "======================================================"
echo " Install complete (${RELEASE_TAG})."
echo
echo " Open https://${DOMAIN}/setup to finish setup"
echo " (create your admin account -- this only works once)."
echo
echo " API is running on port ${API_PORT}."
echo " API key for the other program (shown once, save it now):"
echo "   ${INTERNAL_API_KEY}"
echo " You can see it again later with: nms api-key show"
echo
echo " Useful commands:"
echo "   nms status"
echo "   nms logs -f"
echo "   nms backup"
echo "======================================================"