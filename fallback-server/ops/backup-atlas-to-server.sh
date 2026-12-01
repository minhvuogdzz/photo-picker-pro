#!/usr/bin/env bash
# ------------------------------------------------------------------------------
# Sao lưu một chiều: MongoDB Atlas (DB CHÍNH) -> MongoDB trên server (BẢN SAO).
#
# Chạy trên server, trong thư mục chứa docker-compose.yml của backend.
# Ghi đè toàn bộ database bản sao trên server bằng dữ liệu hiện tại của Atlas.
# KHÔNG BAO GIỜ ghi ngược lên Atlas.
#
# Cách dùng:
#   ATLAS_ENV_FILE=./.env MONGO_CONTAINER=mvd-mongo bash backup-atlas-to-server.sh
#
# Cron mỗi giờ (crontab -e):
#   0 * * * * cd /đường-dẫn/mvd-ecosystem && bash fallback-server/ops/backup-atlas-to-server.sh >> /var/log/atlas-backup.log 2>&1
# ------------------------------------------------------------------------------
set -euo pipefail

ATLAS_ENV_FILE="${ATLAS_ENV_FILE:-./.env}"
MONGO_CONTAINER="${MONGO_CONTAINER:-mvd-mongo}"
DB_NAME="${DB_NAME:-photodb}"
# Nếu Mongo trên server đặt user/password, truyền URI đầy đủ qua biến này.
LOCAL_URI="${LOCAL_URI:-mongodb://localhost:27017/?directConnection=true}"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

if [[ ! -f "$ATLAS_ENV_FILE" ]]; then
  log "LỖI: không tìm thấy $ATLAS_ENV_FILE (cần dòng DATABASE_URL=mongodb+srv://...)"
  exit 1
fi

ATLAS_URI="$(grep -E '^DATABASE_URL=' "$ATLAS_ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
if [[ "$ATLAS_URI" != mongodb+srv://* && "$ATLAS_URI" != mongodb://*mongodb.net* ]]; then
  log "LỖI: DATABASE_URL trong $ATLAS_ENV_FILE không trỏ tới MongoDB Atlas. Dừng để tránh ghi đè nhầm."
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -qx "$MONGO_CONTAINER"; then
  log "LỖI: container $MONGO_CONTAINER không chạy."
  exit 1
fi

# Truyền URI qua file cấu hình tạm bên trong container thay vì tham số dòng lệnh,
# để mật khẩu Atlas không lộ trong `ps`.
CONFIG_PATH="/tmp/atlas-dump-$$.yaml"
trap 'docker exec "$MONGO_CONTAINER" rm -f "$CONFIG_PATH" >/dev/null 2>&1 || true' EXIT
printf 'uri: "%s"\n' "$ATLAS_URI" | docker exec -i "$MONGO_CONTAINER" sh -c "umask 077 && cat > $CONFIG_PATH"

log "Bắt đầu sao lưu Atlas/$DB_NAME -> $MONGO_CONTAINER/$DB_NAME ..."
docker exec "$MONGO_CONTAINER" mongodump --config="$CONFIG_PATH" --db="$DB_NAME" --archive --gzip --quiet \
  | docker exec -i "$MONGO_CONTAINER" mongorestore --uri="$LOCAL_URI" --archive --gzip --drop \
      --nsInclude="${DB_NAME}.*" --quiet

log "Hoàn tất. Số bản ghi trên bản sao:"
docker exec "$MONGO_CONTAINER" mongosh "$LOCAL_URI" --quiet --eval "
  const d = db.getSiblingDB('$DB_NAME');
  d.getCollectionNames().sort().forEach(c => print('  ' + c + ': ' + d.getCollection(c).estimatedDocumentCount()));
"
