#!/usr/bin/env bash
# Invoked via SSH by store.sh. The server keeps a copy of every distinct live executable.
set -euo pipefail
umask 077
service=primestanki-crm.service
live=/usr/local/bin/primestanki-crm
base=http://192.168.0.10:8082
backups=/var/backups/primestanki-crm
exec 9>/run/lock/primestanki-store.lock
flock -w 30 9

binary_hash() { sha256sum "$1" | awk '{print $1}'; }
page_hash() { curl -fsS --max-time 10 "$base/store/" | sha256sum | awk '{print $1}'; }
check_upload() { [[ $1 =~ ^/usr/local/bin/[.]primestanki-store[.][a-zA-Z0-9]+$ ]]; }
check_url() { curl -fsS --max-time 10 -o /dev/null "$base$1"; }
verify() {
  curl -fsS --max-time 3 --retry 8 --retry-delay 1 --retry-connrefused -o /dev/null "$base/healthz" || return 1
  systemctl is-active --quiet "$service" || return 1
  local html
  html=$(page_hash) || return 1
  [[ $html == "$1" ]] || { echo "Unexpected storefront hash $html" >&2; return 1; }
  check_url /store/catalog.json && check_url /store/content.json &&
    check_url /store/oree-ph3015.usdz && check_url /store/prime-logo.svg && check_url / || return 1
  echo "Healthy. Store HTML SHA-256: $html"
}
backup() {
  local sum
  sum=$(binary_hash "$live")
  previous="$backups/${sum:0:16}"
  mkdir -p "$previous"
  if [[ ! -e "$previous/service" ]]; then
    cp -p "$live" "$previous/service.tmp"
    [[ $(binary_hash "$previous/service.tmp") == "$sum" ]]
    mv "$previous/service.tmp" "$previous/service"
  fi
  [[ $(binary_hash "$previous/service") == "$sum" ]]
  echo "$sum" > "$previous/binary.sha256"
  if [[ ! -s "$previous/html.sha256" ]]; then
    page_hash > "$previous/html.sha256"
  fi
  echo "Backup: ${sum:0:16} ($previous)"
}

case "$1" in
  current) binary_hash "$live"; exit ;;
  backup) backup; exit ;;
  stage) mktemp /usr/local/bin/.primestanki-store.XXXXXXXXXX; exit ;;
  discard) check_upload "$2"; rm -f -- "$2"; exit ;;
  status) systemctl is-active "$service"; binary_hash "$live"; verify "$(page_hash)"; exit ;;
  verify) verify "$2"; exit ;;
  activate)
    next=$2
    check_upload "$next"
    [[ -f $next && ! -L $next && $3 =~ ^[0-9a-f]{64}$ && $4 =~ ^[0-9a-f]{64}$ ]]
    [[ $(binary_hash "$next") == "$3" ]] || { echo 'Transfer checksum mismatch' >&2; exit 1; }
    html=$4
    echo "Activating Git commit $5"
    ;;
  rollback)
    [[ $2 =~ ^[0-9a-f]{16}$ ]]
    source_dir="$backups/$2"
    [[ $(binary_hash "$source_dir/service") == "$(cat "$source_dir/binary.sha256")" ]]
    html=$(cat "$source_dir/html.sha256")
    next=$(mktemp /usr/local/bin/.primestanki-store.XXXXXXXXXX)
    cp "$source_dir/service" "$next"
    ;;
  *) exit 2 ;;
esac

backup
restore_previous() {
  echo 'Release failed. Restoring previous executable.' >&2
  local restore
  restore=$(mktemp /usr/local/bin/.primestanki-store.XXXXXXXXXX)
  cp -p "$previous/service" "$restore"
  mv -f "$restore" "$live"
  systemctl restart "$service"
  verify "$(cat "$previous/html.sha256")"
}
chmod 0755 "$next"
trap restore_previous EXIT
mv -f "$next" "$live"
systemctl restart "$service"
verify "$html"
trap - EXIT
echo "Active binary: $(binary_hash "$live")"
