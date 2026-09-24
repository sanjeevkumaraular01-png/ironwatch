#!/bin/sh
# PostgreSQL backups for Webyne IronWatch, run by the "db-backup" compose service.
# Writes custom-format dumps (restore with pg_restore) and prunes old ones.
#   One-off backup:  docker compose run --rm -e BACKUP_ONCE=1 db-backup
set -eu

INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
DIR="${BACKUP_DIR:-/backups}"
HOST="${PGHOST:-postgres}"
export PGPASSWORD="$POSTGRES_PASSWORD"

backup() {
  stamp=$(date +%Y%m%d-%H%M%S)
  tmp="$DIR/.nexusbmc-$stamp.dump.partial"
  out="$DIR/nexusbmc-$stamp.dump"
  if pg_dump -h "$HOST" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6 -f "$tmp"; then
    mv "$tmp" "$out"
    echo "[backup] $(date '+%Y-%m-%dT%H:%M:%S') wrote $out ($(du -h "$out" | cut -f1))"
  else
    rm -f "$tmp"
    echo "[backup] $(date '+%Y-%m-%dT%H:%M:%S') FAILED" >&2
    return 1
  fi
  find "$DIR" -name 'nexusbmc-*.dump' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[backup] pruned /'
}

if [ "${BACKUP_ONCE:-0}" = "1" ]; then
  backup
  exit $?
fi

echo "[backup] every ${INTERVAL_HOURS}h, keeping ${KEEP_DAYS} days in $DIR"
while true; do
  backup || true
  sleep $((INTERVAL_HOURS * 3600))
done
