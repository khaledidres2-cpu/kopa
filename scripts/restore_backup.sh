#!/usr/bin/env bash
# Restore an encrypted Kopa backup into a database.  DANGER: the target's public schema is replaced.
# Use a NEW empty database (e.g. a new Neon branch), check it, then point the API to it.
#
#   BACKUP_PASSPHRASE=... TARGET_DATABASE_URL=postgresql://... scripts/restore_backup.sh kopa-backup-....dump.gpg
set -euo pipefail
FILE="${1:?usage: restore_backup.sh <file.dump.gpg>}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is not set}"
DST="${TARGET_DATABASE_URL/postgresql+psycopg:/postgresql:}"
if [ "${CONFIRM:-}" != "yes" ]; then
  echo "This REPLACES everything in the target database. Run again with CONFIRM=yes to continue." >&2; exit 1
fi
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt --output "$WORK/kopa.dump" "$FILE" 3<<<"$BACKUP_PASSPHRASE"
psql "$DST" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$DST" "$WORK/kopa.dump"
# Recreate the restricted app role's rights (row-level security; see migration 0010).
(cd "$(dirname "$0")/../backend" && DATABASE_URL="$DST" python - <<'PY'
import importlib.util, os
from sqlalchemy import create_engine
spec = importlib.util.spec_from_file_location("m", "migrations/versions/0010_row_level_security.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
url = os.environ["DATABASE_URL"].replace("postgresql://", "postgresql+psycopg://", 1)
with create_engine(url).begin() as conn:
    for s in m.ROLE_SETUP:
        conn.exec_driver_sql(s)
print("app role rights restored")
PY
)
echo "Restored $FILE into the target database."
