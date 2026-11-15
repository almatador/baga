#!/bin/sh
set -e

# Migrations are additive-only by policy, so applying them on boot is safe and
# keeps a fresh container from serving against a stale schema.
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[entrypoint] applying database migrations…"
  npx prisma migrate deploy
fi

exec "$@"
