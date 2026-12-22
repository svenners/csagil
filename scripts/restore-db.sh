#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-dump-file (.dump | .backup | .sql | .sql.gz)>" >&2
  exit 1
fi

DUMP_FILE="$1"
if [ ! -f "$DUMP_FILE" ]; then
  echo "Error: dump file not found: $DUMP_FILE" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_DIR"

if [ ! -f .env ]; then
  echo "Error: .env not found in $PROJECT_DIR. Copy .env.example to .env first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

PG_USER="${POSTGRES_USER:-csagil_user}"
PG_DB="${POSTGRES_DB:-csagil_db}"

echo "==> Ensuring postgres container is running and healthy..."
docker compose up -d --wait postgres

echo "==> Stopping csagil web container during restore..."
docker compose stop csagil || true

echo "==> Resetting public schema in database '$PG_DB'..."
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$PG_DB" <<SQL
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO "${PG_USER}";
GRANT ALL ON SCHEMA public TO public;
SQL

echo "==> Restoring dump: $DUMP_FILE"
case "$DUMP_FILE" in
  *.dump|*.backup|*.tar)
    docker compose exec -T postgres pg_restore \
      --no-owner \
      --no-privileges \
      --role="$PG_USER" \
      --exit-on-error \
      -U "$PG_USER" \
      -d "$PG_DB" < "$DUMP_FILE"
    ;;
  *.sql.gz)
    gunzip -c "$DUMP_FILE" \
      | sed -E '/^ALTER .* OWNER TO /d; /^GRANT /d; /^REVOKE /d; /^SET default_table_access_method/d' \
      | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$PG_DB"
    ;;
  *.sql)
    sed -E '/^ALTER .* OWNER TO /d; /^GRANT /d; /^REVOKE /d; /^SET default_table_access_method/d' "$DUMP_FILE" \
      | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$PG_DB"
    ;;
  *)
    echo "Unsupported dump extension: $DUMP_FILE (expected .dump, .backup, .tar, .sql, or .sql.gz)" >&2
    exit 1
    ;;
esac

echo "==> Starting csagil web container..."
docker compose up -d --wait csagil

echo "==> Verifying restored row counts..."
docker compose exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -c "
SELECT table_name,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM public.%I', table_name), false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
"

echo "==> Restore complete! Verify app health at: http://127.0.0.1:3001${NEXT_PUBLIC_BASE_PATH:-/brasil}/api/health"
