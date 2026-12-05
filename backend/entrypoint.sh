#!/bin/sh
# Container start: wait for DB -> migrations -> optional demo seed -> API (single worker: the live
# WebSocket hub and rate limits are in-process; scale out later with Redis pub/sub).
set -e
python -m app.wait_db
alembic upgrade head
if [ "${SEED_DEMO:-false}" = "true" ]; then
  python -m app.seed
fi
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips='*'
