#!/usr/bin/env bash
# Chạy trên VPS (cài ở /usr/local/bin/crmcontent-deploy, chủ sở hữu root).
# Nhận mã nguồn dạng tar.gz qua stdin, dựng và build bản phát hành mới trong releases/. Build xong mới sao lưu
# database (khi có migration), chạy migration, chuyển "current" sang bản mới và khởi động lại CRM, worker.
# Bản mới không lên được thì quay về bản cũ; bản cũ chạy được trên database đã nâng cấp.
# Tham số 1: tên bản (mã commit), chỉ giữ chữ, số, dấu chấm, gạch.
set -euo pipefail

BASE=/var/www/content.clawfree.io.vn
APP_USER=crmcontent
KEEP=5
HEALTH=http://127.0.0.1:3100/login
BACKUPS="$BASE/shared/backups"
# mysqldump trong PATH của VPS là của MariaDB, không dùng được cho MySQL 8.4.
MYSQLDUMP=/opt/mysql-8.4/usr/bin/mysqldump

exec 9>/run/lock/crmcontent-deploy.lock
flock -w 900 9 || { echo "Đang có lượt deploy khác chạy quá lâu." >&2; exit 1; }

rev=$(printf %s "${1:-manual}" | tr -cd 'A-Za-z0-9._-' | cut -c1-40)
dir="$BASE/releases/$(date -u +%Y%m%d%H%M%S)-${rev:-manual}"
log() { echo "[deploy $(date -u +%H:%M:%S)] $*"; }
fail() { log "LỖI: $*"; rm -rf "$dir"; exit 1; }

# Bản trên VPS luôn chạy production: sửa .env dùng chung nếu thiếu hoặc khác.
envfile="$BASE/shared/.env"
[ -f "$envfile" ] || { echo "Thiếu $envfile" >&2; exit 1; }
if ! grep -qx 'NODE_ENV=production' "$envfile"; then
  log "Đặt NODE_ENV=production trong $envfile"
  if grep -q '^NODE_ENV=' "$envfile"; then sed -i 's/^NODE_ENV=.*/NODE_ENV=production/' "$envfile"; else sed -i '1i NODE_ENV=production' "$envfile"; fi
fi

mkdir -p "$dir"
log "Nhận mã nguồn vào $dir"
tar -xz -C "$dir" --no-same-owner --no-same-permissions || fail "không giải nén được mã nguồn"
[ -f "$dir/package.json" ] && [ -f "$dir/pnpm-lock.yaml" ] || fail "thiếu package.json hoặc pnpm-lock.yaml"
ln -s "$BASE/shared/.env" "$dir/.env"
chown -R "$APP_USER:$APP_USER" "$dir"

run() { (cd "$dir" && sudo -u "$APP_USER" -H env HOME="$BASE" NEXT_TELEMETRY_DISABLED=1 CI=true "$@"); }
# Cài cả devDependencies (cần cho build); build và các lệnh sau chạy ở production.
prod() { run env NODE_ENV=production "$@"; }
log "Cài thư viện"; run pnpm install --frozen-lockfile --reporter=append-only || fail "pnpm install"
log "Build"; prod pnpm build || fail "build. Database chưa bị thay đổi, bản cũ vẫn đang chạy"
log "Sao lưu và chạy migration"
prod env MYSQLDUMP_PATH="$MYSQLDUMP" node packages/core/src/cli.ts migrate --backup-dir "$BACKUPS" || fail "sao lưu hoặc migration. Bản cũ vẫn đang chạy"
prod node packages/core/src/cli.ts check || fail "kiểm tra cấu hình. Bản cũ vẫn đang chạy"

previous=$(readlink -f "$BASE/current" 2>/dev/null || true)
ln -sfn "$dir" "$BASE/current.next" && mv -Tf "$BASE/current.next" "$BASE/current"
log "Khởi động lại CRM và worker"
systemctl restart crmcontent-web crmcontent-worker

ok=
for _ in $(seq 1 30); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH")" = 200 ]; then ok=1; break; fi
  sleep 1
done
if [ -z "$ok" ]; then
  if [ -n "$previous" ] && [ -d "$previous" ]; then
    log "Bản mới không trả lời, quay về $(basename "$previous")"
    ln -sfn "$previous" "$BASE/current.next" && mv -Tf "$BASE/current.next" "$BASE/current"
    systemctl restart crmcontent-web crmcontent-worker
  fi
  exit 1
fi

# Giữ vài bản gần nhất để quay lại khi cần.
current=$(readlink -f "$BASE/current")
ls -1dt "$BASE"/releases/*/ 2>/dev/null | sed 's#/$##' | tail -n +$((KEEP + 1)) | while read -r old; do
  [ "$old" != "$current" ] && rm -rf "$old"
done
# Bản sao lưu chỉ có khi deploy kèm migration; giữ cùng số lượng.
ls -1t "$BACKUPS"/*.sql.gz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done || true
log "Xong: $(basename "$dir")"
