-- CreateTable
CREATE TABLE "subnets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cidr" TEXT NOT NULL,
    "name" TEXT,
    "vlan" INTEGER,
    "gateway" TEXT,
    "purpose" TEXT,
    "location" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subnets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_allocations" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "subnetId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "assetId" TEXT,
    "customerId" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ip_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subnets_organizationId_cidr_key" ON "subnets"("organizationId", "cidr");

-- CreateIndex
CREATE INDEX "ip_allocations_assetId_idx" ON "ip_allocations"("assetId");

-- CreateIndex
CREATE INDEX "ip_allocations_organizationId_idx" ON "ip_allocations"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ip_allocations_subnetId_address_key" ON "ip_allocations"("subnetId", "address");

-- AddForeignKey
ALTER TABLE "ip_allocations" ADD CONSTRAINT "ip_allocations_subnetId_fkey" FOREIGN KEY ("subnetId") REFERENCES "subnets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_allocations" ADD CONSTRAINT "ip_allocations_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

