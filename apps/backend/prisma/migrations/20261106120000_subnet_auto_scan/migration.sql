-- AlterTable: a managed block is scanned automatically through the DC agent of its network, and what is found is added to the inventory
ALTER TABLE "subnets" ADD COLUMN     "scanEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "scanEveryHours" INTEGER NOT NULL DEFAULT 6,
ADD COLUMN     "autoImport" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastScanAt" TIMESTAMP(3),
ADD COLUMN     "lastScanJobId" TEXT;

-- AlterTable: a scan started for a managed block remembers the block
ALTER TABLE "discovery_jobs" ADD COLUMN     "subnetId" TEXT;

-- CreateIndex
CREATE INDEX "discovery_jobs_subnetId_idx" ON "discovery_jobs"("subnetId");
