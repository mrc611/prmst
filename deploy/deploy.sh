#!/usr/bin/env bash
set -euo pipefail

TARGET="${DEPLOY_TARGET:-root@192.168.0.10}"
SSH_KEY="${DEPLOY_SSH_KEY:-$HOME/.ssh/id_ed25519_primestanki}"
APP_DIR="/opt/primestanki"
SERVICE="primestanki"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCHIVE="$(mktemp "${TMPDIR:-/tmp}/primestanki.XXXXXX.tar.gz")"
trap 'rm -f "$ARCHIVE"' EXIT

if [[ ! -f "$SSH_KEY" ]]; then
  echo "SSH key not found: $SSH_KEY" >&2
  exit 1
fi

cd "$ROOT"
COPYFILE_DISABLE=1 tar -czf "$ARCHIVE" \
  --exclude='._*' \
  --exclude='catalog-source' \
  --exclude='.git' \
  --exclude='.env*' \
  --exclude='deploy' \
  server.py index.html styles.css app.js dark.svg light.svg Vector.svg assets

SSH=(ssh -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new)
SCP=(scp -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new)

"${SSH[@]}" "$TARGET" "mkdir -p '$APP_DIR'"
"${SCP[@]}" "$ARCHIVE" "$TARGET:/tmp/primestanki-deploy.tar.gz"
"${SCP[@]}" "$ROOT/deploy/$SERVICE.service" "$TARGET:/tmp/$SERVICE.service"
"${SSH[@]}" "$TARGET" "set -eu
  tar -xzf /tmp/primestanki-deploy.tar.gz -C '$APP_DIR'
  chown -R www-data:www-data '$APP_DIR'
  install -o root -g root -m 0644 /tmp/$SERVICE.service /etc/systemd/system/$SERVICE.service
  rm -f /tmp/primestanki-deploy.tar.gz /tmp/$SERVICE.service
  systemctl daemon-reload
  systemctl enable --now $SERVICE
  systemctl restart $SERVICE
  systemctl --no-pager --full status $SERVICE
  curl -fsS http://127.0.0.1:4173/ -o /dev/null
  echo 'HTTP check: OK'"
