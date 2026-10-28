-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "inventoryStatus" TEXT;

-- CreateTable
CREATE TABLE "asset_connections" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "port" TEXT NOT NULL,
    "localPort" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_connections_targetId_idx" ON "asset_connections"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_connections_assetId_kind_targetId_port_key" ON "asset_connections"("assetId", "kind", "targetId", "port");

-- AddForeignKey
ALTER TABLE "asset_connections" ADD CONSTRAINT "asset_connections_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_connections" ADD CONSTRAINT "asset_connections_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

