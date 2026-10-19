-- CreateTable
CREATE TABLE "hardware_inventory_revisions" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "baseline" BOOLEAN NOT NULL DEFAULT false,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "data" JSONB NOT NULL,

    CONSTRAINT "hardware_inventory_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bmc_client_access" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "createdById" TEXT,
    "username" TEXT NOT NULL,
    "accountUri" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "removedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bmc_client_access_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hardware_inventory_revisions_assetId_collectedAt_idx" ON "hardware_inventory_revisions"("assetId", "collectedAt");

-- CreateIndex
CREATE INDEX "bmc_client_access_status_expiresAt_idx" ON "bmc_client_access"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "bmc_client_access_assetId_createdAt_idx" ON "bmc_client_access"("assetId", "createdAt");

-- AddForeignKey
ALTER TABLE "hardware_inventory_revisions" ADD CONSTRAINT "hardware_inventory_revisions_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bmc_client_access" ADD CONSTRAINT "bmc_client_access_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

