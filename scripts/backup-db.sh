#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_DIR"

if [ ! -f .env ]; then
  echo "Error: .env not found in $PROJECT_DIR." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

PG_USER="${POSTGRES_USER:-csagil_user}"
PG_DB="${POSTGRES_DB:-csagil_db}"
BACKUP_DIR="${1:-$PROJECT_DIR/backups}"
mkdir -p "$BACKUP_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/csagil-${STAMP}.dump"

echo "==> Backing up '$PG_DB' to $OUT_FILE..."
docker compose exec -T postgres pg_dump \
  -U "$PG_USER" \
  -d "$PG_DB" \
  --format=custom \
  --no-owner \
  --no-privileges > "$OUT_FILE"

echo "==> Backup complete: $(ls -lh "$OUT_FILE")"
