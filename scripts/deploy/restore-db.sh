#!/usr/bin/env bash
# Restore the IronWatch database from a backup made by the db-backup service.
#   bash scripts/deploy/restore-db.sh infrastructure/docker/backups/nexusbmc-20261001-020000.dump
#
# Stops the backend, replaces the database contents, starts the backend again.
# Stored BMC passwords only decrypt with the same ENCRYPTION_KEY that was used when the
# backup was made, so restore onto a server whose .env has that key.
set -euo pipefail

DUMP="${1:?Usage: restore-db.sh <path-to-.dump>}"
[ -s "$DUMP" ] || { echo "No such backup: $DUMP"; exit 1; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/infrastructure/docker"
DB_USER=$(grep '^DB_USER=' .env | cut -d= -f2-); DB_NAME=$(grep '^DB_NAME=' .env | cut -d= -f2-)

read -r -p "Replace database '$DB_NAME' with $DUMP? Type RESTORE to continue: " answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled"; exit 1; }

echo "== Safety copy of the current database first"
docker compose run --rm -e BACKUP_ONCE=1 db-backup

docker compose stop backend
echo "== Restoring"
docker exec -i nexusbmc-postgres pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner --exit-on-error < "$DUMP"
docker compose start backend
echo "== Done. Check: bash scripts/deploy/check.sh"
