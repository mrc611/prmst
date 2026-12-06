#!/usr/bin/env bash
set -euo pipefail

TARGET="${DEPLOY_TARGET:-root@192.168.0.10}"
SSH_KEY="${DEPLOY_SSH_KEY:-$HOME/.ssh/id_ed25519_primestanki}"
APP_DIR="/opt/primestanki"
SERVICE="primestanki"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCHIVE="$(mktemp "${TMPDIR:-/tmp}/primestanki.XXXXXX.tar.gz")"
trap 'rm -f "$ARCHIVE"' EXIT

if [[ "${1:-}" != "--local" && "${1:-}" != "--package" && ! -f "$SSH_KEY" ]]; then
  echo "SSH key not found: $SSH_KEY" >&2
  exit 1
fi

cd "$ROOT"
"${DEPLOY_PYTHON:-/usr/bin/python3}" brand_guard.py
COPYFILE_DISABLE=1 tar -czf "$ARCHIVE" \
  --exclude='._*' \
  --exclude='catalog-source' \
  --exclude='.git' \
  --exclude='.env*' \
  --exclude='deploy' \
  server.py catalog_pages.py site_data.py brand_guard.py leads.py tasks.py passport_pdf.py outbox.py management.py rate_limits.py drawings.py storefront.py analytics.py drafts.py pricing.py price_documents.py index.html styles.css app.js dark.svg light.svg Vector.svg assets data

if [[ "${1:-}" == "--package" ]]; then
  if [[ -z "${2:-}" || -e "$2" ]]; then
    echo "Specify a new archive path: deploy.sh --package /absolute/path/primestanki.tar.gz" >&2
    exit 1
  fi
  cp "$ARCHIVE" "$2"
  exit
fi

if [[ "${1:-}" == "--local" ]]; then
  if systemctl is-active --quiet primestanki.service; then
    SERVICE="primestanki"
  elif systemctl is-active --quiet primstanki.service; then
    SERVICE="primstanki"
  else
    echo "No active Primstanki systemd service found on this runner." >&2
    exit 1
  fi

  APP_DIR="/opt/$SERVICE"
  if [[ "$(systemctl show --property=WorkingDirectory --value "$SERVICE.service")" != "$APP_DIR" ]]; then
    echo "Unexpected working directory for $SERVICE.service. Expected $APP_DIR." >&2
    exit 1
  fi

  systemctl_command=(systemctl)
  if (( EUID != 0 )); then
    systemctl_command=(sudo -n systemctl)
    sudo -n -l systemctl restart "$SERVICE.service" >/dev/null
  fi

  if [[ -w "$APP_DIR" ]]; then
    tar --no-same-owner -xzf "$ARCHIVE" -C "$APP_DIR"
  else
    sudo -n -u www-data tar --no-same-owner -xzf - -C "$APP_DIR" < "$ARCHIVE"
  fi
  "${systemctl_command[@]}" restart "$SERVICE.service"
  curl --fail --silent --show-error --retry 5 --retry-connrefused --max-time 5 http://127.0.0.1:4173/healthz -o /dev/null
  echo 'HTTP check: OK'
  exit
fi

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
  curl -fsS http://127.0.0.1:4173/healthz -o /dev/null
  echo 'HTTP check: OK'"
