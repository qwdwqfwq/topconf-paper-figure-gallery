#!/usr/bin/env bash
set -euo pipefail
# A separate service only. No Caddy, gallery frontend, release symlink or freeze lock changes.
source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
target=/opt/gallery-search
asset_root=/opt/gallery-static/releases/20261204-c00271a93f0d/forge
test -d "$asset_root"
test ! -e "$target"
test ! -e /etc/systemd/system/gallery-search.service
test -d /home/ubuntu/clip-eval-20261204/deps
if ss -ltnH 'sport = :8092' | read -r _; then echo 'Port 8092 already used' >&2; exit 1; fi
sudo install -d -m 755 -o ubuntu -g ubuntu "$target"
cp "$source_dir"/*.mjs "$source_dir/clip-worker.py" "$target/"
cp -a /home/ubuntu/clip-eval-20261204/deps "$target/deps"
node "$target/snapshot-assets.mjs" "$asset_root" "$target/assets.lock.json"
cat > "$target/service.env" <<'EOF'
GALLERY_ASSET_ROOT=/opt/gallery-static/releases/20261204-c00271a93f0d/forge
GALLERY_ASSET_LOCK=/opt/gallery-search/assets.lock.json
GALLERY_PYTHON=/usr/bin/python3
PYTHONPATH=/opt/gallery-search/deps
PYTHONDONTWRITEBYTECODE=1
PORT=8092
EOF
sudo install -m 644 "$source_dir/gallery-search.service" /etc/systemd/system/gallery-search.service
sudo systemctl daemon-reload
sudo systemctl start gallery-search
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8092/api/retrieval/v1/health; then echo; exit 0; fi
  sleep 1
done
sudo systemctl stop gallery-search
echo 'Isolated service failed health check; left stopped' >&2
exit 1
