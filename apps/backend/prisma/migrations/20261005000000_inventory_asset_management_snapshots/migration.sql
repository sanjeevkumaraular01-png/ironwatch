-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "assetTag" TEXT,
ADD COLUMN     "heightU" INTEGER,
ADD COLUMN     "purchaseDate" TIMESTAMP(3),
ADD COLUMN     "warrantyExpiry" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "inventory_snapshots" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "day" TEXT NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "inventory_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_snapshots_organizationId_takenAt_idx" ON "inventory_snapshots"("organizationId", "takenAt");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_snapshots_organizationId_day_key" ON "inventory_snapshots"("organizationId", "day");

-- AddForeignKey
ALTER TABLE "inventory_snapshots" ADD CONSTRAINT "inventory_snapshots_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

