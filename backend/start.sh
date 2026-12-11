#!/bin/sh
# Production start: update database tables, load demo data if enabled, then serve the API.
set -e
alembic upgrade head
if [ "$KOPA_DEMO" = "1" ]; then python -m app.seed_demo; fi
python -m app.bootstrap_admin
exec python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips='*'
