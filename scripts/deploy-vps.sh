#!/usr/bin/env bash
# Deploy tay từ thư mục mã nguồn trên máy này (kể cả thay đổi chưa commit) lên VPS.
# Cùng đường với GitHub Actions: gửi mã nguồn cho /usr/local/bin/crmcontent-deploy trên VPS,
# script đó build bản mới rồi mới chuyển sang. Không đụng .env, ảnh và database trên VPS.
#   bash scripts/deploy-vps.sh
set -euo pipefail

HOST="${DEPLOY_HOST:-root@160.22.107.212}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
rev="local-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo manual)"

# Chỉ gửi các tệp git theo dõi hoặc chưa theo dõi nhưng không bị .gitignore loại (không có node_modules, .env, media).
cd "$ROOT"
git ls-files -z -co --exclude-standard | command grep -zv -e '^Claude outputs/' -e '^\.claude/' \
  | COPYFILE_DISABLE=1 tar -cz --null -T - \
  | ssh "$HOST" /usr/local/bin/crmcontent-deploy "$rev"
