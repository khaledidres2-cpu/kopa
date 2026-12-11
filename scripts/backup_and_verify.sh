#!/usr/bin/env bash
# Daily backup with a real restore test. Used by .github/workflows/backup.yml; can also be run by hand.
#
#   SOURCE_DATABASE_URL  the live database (postgresql://...; sslmode is kept as given)
#   BACKUP_PASSPHRASE    long secret; the backup file is useless without it
#   RESTORE_TEST_URL     an EMPTY scratch database used to prove the backup restores (it is wiped)
#   OUT_DIR              where the encrypted file is written (default: ./backup-out)
#
# Steps: dump (one consistent snapshot) -> encrypt -> decrypt the encrypted file again -> restore into the
# scratch database -> check every table's row count against the snapshot -> check the app accepts the schema.
set -euo pipefail

: "${SOURCE_DATABASE_URL:?SOURCE_DATABASE_URL is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
: "${RESTORE_TEST_URL:?RESTORE_TEST_URL is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 16 ]; then echo "BACKUP_PASSPHRASE must be at least 16 characters" >&2; exit 1; fi

# libpq wants postgresql://, the app may use postgresql+psycopg://
SRC="${SOURCE_DATABASE_URL/postgresql+psycopg:/postgresql:}"; SRC="${SRC/postgres:\/\//postgresql://}"
DST="${RESTORE_TEST_URL/postgresql+psycopg:/postgresql:}"
OUT_DIR="${OUT_DIR:-./backup-out}"
STAMP="$(date -u +%Y-%m-%d_%H%M)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT_DIR"

echo "1/5 dump"
# Row counts and the dump come from ONE snapshot, so the restore check is exact even while clinics work.
SNAP_COUNTS="$WORK/source_counts.txt"
python "$(dirname "$0")/snapshot_dump.py" "$SRC" "$WORK/kopa.dump" "$SNAP_COUNTS"
COUNT_SQL="SELECT string_agg(format('SELECT %L AS t, count(*) AS n FROM %I', tablename, tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public'"

echo "2/5 encrypt"
FILE="$OUT_DIR/kopa-backup-$STAMP.dump.gpg"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
    --output "$FILE" "$WORK/kopa.dump" 3<<<"$BACKUP_PASSPHRASE"
rm -f "$WORK/kopa.dump"   # only the encrypted copy is kept

echo "3/5 decrypt (proves the passphrase opens it)"
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt --output "$WORK/check.dump" "$FILE" 3<<<"$BACKUP_PASSPHRASE"

echo "4/5 restore into the scratch database"
psql "$DST" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$DST" "$WORK/check.dump"
QUERY_DST="$(psql "$DST" -qAt -c "$COUNT_SQL")"
psql "$DST" -v ON_ERROR_STOP=1 -qAt -F' ' -c "SET row_security = off" -c "SELECT t, n FROM ($QUERY_DST) c ORDER BY t" > "$WORK/restored_counts.txt"
if ! diff -u "$SNAP_COUNTS" "$WORK/restored_counts.txt"; then echo "RESTORE CHECK FAILED: row counts differ" >&2; exit 1; fi
TABLES="$(wc -l < "$SNAP_COUNTS")"; ROWS="$(awk '{s+=$2} END {print s+0}' "$SNAP_COUNTS")"
[ "$TABLES" -gt 5 ] || { echo "RESTORE CHECK FAILED: too few tables ($TABLES)" >&2; exit 1; }

echo "5/5 the app accepts the restored database"
if [ -d backend ]; then
  (cd backend && DATABASE_URL="$DST" python -m alembic check)
fi

echo "OK: $FILE  ($(du -h "$FILE" | cut -f1); $TABLES tables, $ROWS rows; restore verified row by table)"
