#!/bin/sh
set -e

# Migrations are deliberately disabled in application startup. Use only a
# separately reviewed staging migration workflow with the Prisma safety gate.
if [ "${RUN_MIGRATIONS:-false}" != "false" ]; then
  echo "[entrypoint] RUN_MIGRATIONS is unsupported; application startup never migrates the database." >&2
  exit 78
fi

exec "$@"
