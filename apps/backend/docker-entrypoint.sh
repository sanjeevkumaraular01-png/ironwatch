#!/bin/sh
# Container entrypoint: sync the database schema, create the first admin on an
# empty database, then start the API.
set -e

if [ "${SKIP_DB_SYNC:-false}" != "true" ]; then
  echo "[entrypoint] Syncing database schema with Prisma..."
  npx prisma db push --skip-generate
fi

USER_COUNT=$(node -e "
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
p.user.count()
  .then((c) => { console.log(c); return p.\$disconnect(); })
  .catch(() => { console.log(-1); });
")

if [ "$USER_COUNT" = "0" ]; then
  echo "[entrypoint] Empty database: creating admin user and default organization..."
  npx prisma db seed
else
  echo "[entrypoint] Database already has $USER_COUNT user(s); skipping seed."
fi

exec "$@"
