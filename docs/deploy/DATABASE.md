# Database: migrations, backups and restore

## Migrations

The schema is `apps/backend/prisma/schema.prisma`; migrations live in
`apps/backend/prisma/migrations/`. On every start the backend container runs
`prisma migrate deploy`, which applies migrations that have not run yet and never drops data
on its own.

A database created earlier with `prisma db push` (no migration history) is detected (Prisma error
P3005). The container then syncs it to the schema once and marks the existing migrations as
applied, after which normal migrations take over.

### Making a schema change (developer machine)

```bash
cd apps/backend
# edit prisma/schema.prisma, then:
npx prisma migrate dev --name short_description   # creates prisma/migrations/<timestamp>_short_description
git add prisma/migrations && git commit
```

Deploying the new code (`scripts/deploy/deploy.sh`) applies it on the server automatically.
Check what ran:

```bash
docker compose exec backend npx prisma migrate status
```

### Verify tables and relations

```bash
docker compose exec postgres psql -U nexusbmc nexusbmc -c '\dt'
docker compose exec backend sh -c \
  'npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code' \
  && echo "database matches the schema"
```

## Backups

The `db-backup` service writes `infrastructure/docker/backups/nexusbmc-YYYYMMDD-HHMMSS.dump`
(PostgreSQL custom format, compressed) right after start and then every `BACKUP_INTERVAL_HOURS`
(24), deleting dumps older than `BACKUP_KEEP_DAYS` (14).

```bash
docker compose run --rm -e BACKUP_ONCE=1 db-backup     # backup now
ls -lh backups/
```

**Keep a copy off the server.** A backup on the same disk does not survive losing the VPS. For
example, from your own machine every day:

```bash
rsync -az root@<VPS IP>:/opt/ironwatch/infrastructure/docker/backups/ ./ironwatch-backups/
```

Also keep `ENCRYPTION_KEY` from `.env` somewhere safe (a password manager). Without it the
restored BMC credentials and alert tokens cannot be decrypted.

## Restore

```bash
cd /opt/ironwatch
bash scripts/deploy/restore-db.sh infrastructure/docker/backups/nexusbmc-20261001-020000.dump
```

The script asks for confirmation, takes a safety backup of the current database, stops the
backend, restores with `pg_restore --clean`, and starts the backend again (which re-applies any
newer migrations).

Restoring on a **new** server: deploy as usual, copy the same `ENCRYPTION_KEY` (and ideally
the whole `.env`) from the old server before the first start, copy the dump over, then run the
restore script.
