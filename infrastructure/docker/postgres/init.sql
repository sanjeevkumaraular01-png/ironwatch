-- Runs once when the PostgreSQL data volume is first created.
-- Schema is managed by Prisma (see the backend container entrypoint); this only enables extensions.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
