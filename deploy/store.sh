#!/usr/bin/env bash
# Build the embedded Go storefront from a Git commit without touching the checkout.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
target=${DEPLOY_TARGET:-root@192.168.0.10}
key=${DEPLOY_SSH_KEY:-$HOME/.ssh/id_ed25519_primestanki}
opts=(-i "$key" -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 -o ServerAliveInterval=20)
assets=${STORE_ASSETS:-$root/site-client/public/store}
action=${1:-help}

remote() {
  ssh "${opts[@]}" "$target" bash -s -- "$@" < "$root/deploy/store-server.sh"
}

asset_digest() {
  python3 - "$1" <<'PY'
from hashlib import sha256
from pathlib import Path
import sys
base = Path(sys.argv[1])
digest = sha256()
for path in sorted(base.rglob('*')):
    if path.is_symlink():
        raise SystemExit(f'Unexpected symlink in store assets: {path}')
    if path.is_file() and path.name != '.DS_Store':
        digest.update(path.relative_to(base).as_posix().encode() + b'\0')
        digest.update(sha256(path.read_bytes()).digest())
print(digest.hexdigest())
PY
}

case "$action" in
  status|backup) remote "$action"; exit ;;
  rollback)
    [[ ${2:-} =~ ^[0-9a-f]{16}$ ]] || { echo 'Expected backup ID (16 hex characters)' >&2; exit 2; }
    remote rollback "$2"; exit ;;
  assets) asset_digest "$assets"; exit ;;
  build|deploy) ;;
  *) echo 'Usage: bash deploy/store.sh {backup|status|assets|build REV|deploy REV|rollback BACKUP_ID}' >&2; exit 2 ;;
esac

revision=$(git rev-parse --verify --end-of-options "${2:?Supply a Git commit, tag or branch}^{commit}")
echo "Git commit: $revision"
work=$(mktemp -d "${TMPDIR:-/tmp}/primestanki-store.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
git archive "$revision" -- site-client cmd/api go.mod go.sum | tar -xf - -C "$work"
app="$work/site-client"
for file in prime-logo.svg catalog.json oree-ph3015.usdz; do
  test -s "$assets/$file" || { echo "Missing $assets/$file" >&2; exit 1; }
done
test -d "$assets/catalog" || { echo "Missing $assets/catalog" >&2; exit 1; }
mkdir -p "$app/public/store"
cp -R "$assets/." "$app/public/store/"
digest=$(asset_digest "$app/public/store")
echo "Store assets: $digest"
if [[ -f "$app/store-assets.sha256" && "$digest" != "$(cat "$app/store-assets.sha256")" ]]; then
  echo 'Store assets differ from the selected version. Set STORE_ASSETS to its saved asset directory.' >&2
  exit 1
fi
(
  cd "$app"
  npm ci --prefer-offline --no-audit --no-fund
  ./node_modules/.bin/tsc --noEmit
  npm run build
)
mkdir -p "$work/cmd/api/web/store"
cp -R "$app/dist/store/." "$work/cmd/api/web/store/"
cp "$app/dist/index.html" "$work/cmd/api/web/store/index.html"
(
  cd "$work"
  go test -count=1 ./cmd/api
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -buildvcs=false -o "$work/service" ./cmd/api
)
binary=$(shasum -a 256 "$work/service" | awk '{print $1}')
page=$(shasum -a 256 "$app/dist/index.html" | awk '{print $1}')
echo "Binary SHA-256: $binary"
echo "Store HTML SHA-256: $page"
if [[ $action == build ]]; then exit 0; fi

# Skip the transfer and the restart if this exact binary is already live.
if [[ $(remote current) == "$binary" ]]; then
  remote verify "$page"
  exit 0
fi
remote backup
upload=$(remote stage)
[[ $upload =~ ^/usr/local/bin/[.]primestanki-store[.][a-zA-Z0-9]+$ ]] || exit 1
trap 'remote discard "$upload" || true; rm -rf -- "$work"' EXIT
scp "${opts[@]}" "$work/service" "$target:$upload"
remote activate "$upload" "$binary" "$page" "$revision"
