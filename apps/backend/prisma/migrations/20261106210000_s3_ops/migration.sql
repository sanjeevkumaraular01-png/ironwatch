-- S3 Workspace M4: node probes and announced alerts, backups to an S3-compatible destination, daily usage

-- AlterTable
ALTER TABLE "s3_nodes" ADD COLUMN     "probeState" TEXT,
ADD COLUMN     "probeError" TEXT,
ADD COLUMN     "probedAt" TIMESTAMP(3),
ADD COLUMN     "announced" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "s3_backups" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bucketId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "destEndpoint" TEXT NOT NULL,
    "destRegion" TEXT NOT NULL DEFAULT 'us-east-1',
    "destBucket" TEXT NOT NULL,
    "destPrefix" TEXT NOT NULL DEFAULT '',
    "destAccessKey" TEXT NOT NULL,
    "destSecretKey" TEXT NOT NULL,
    "destPathStyle" BOOLEAN NOT NULL DEFAULT true,
    "everyHours" INTEGER NOT NULL DEFAULT 24,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "lastObjects" INTEGER,
    "lastBytes" BIGINT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "s3_backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_backup_runs" (
    "id" TEXT NOT NULL,
    "backupId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "scanned" INTEGER NOT NULL DEFAULT 0,
    "copied" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "s3_backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_usage_daily" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bucketId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "objects" INTEGER NOT NULL DEFAULT 0,
    "egressBytes" BIGINT NOT NULL DEFAULT 0,
    "downloads" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "s3_usage_daily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "s3_backups_bucketId_idx" ON "s3_backups"("bucketId");

-- CreateIndex
CREATE INDEX "s3_backups_organizationId_idx" ON "s3_backups"("organizationId");

-- CreateIndex
CREATE INDEX "s3_backup_runs_backupId_startedAt_idx" ON "s3_backup_runs"("backupId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "s3_usage_daily_bucketId_date_key" ON "s3_usage_daily"("bucketId", "date");

-- CreateIndex
CREATE INDEX "s3_usage_daily_organizationId_date_idx" ON "s3_usage_daily"("organizationId", "date");

-- AddForeignKey
ALTER TABLE "s3_backups" ADD CONSTRAINT "s3_backups_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "s3_buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_backup_runs" ADD CONSTRAINT "s3_backup_runs_backupId_fkey" FOREIGN KEY ("backupId") REFERENCES "s3_backups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_usage_daily" ADD CONSTRAINT "s3_usage_daily_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "s3_buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
