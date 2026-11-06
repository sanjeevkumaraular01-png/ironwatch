-- AlterTable: an address recorded automatically from the server that carries it (released again when it no longer does)
ALTER TABLE "ip_allocations" ADD COLUMN     "auto" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: who answers on the network (IP -> MAC), from switch ARP tables and DC agents' ARP caches
CREATE TABLE "ip_neighbors" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "mac" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceName" TEXT,
    "interface" TEXT,
    "vlan" INTEGER,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ip_neighbors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_neighbors_organizationId_address_mac_source_sourceId_key" ON "ip_neighbors"("organizationId", "address", "mac", "source", "sourceId");

-- CreateIndex
CREATE INDEX "ip_neighbors_organizationId_address_idx" ON "ip_neighbors"("organizationId", "address");

-- CreateIndex
CREATE INDEX "ip_neighbors_lastSeenAt_idx" ON "ip_neighbors"("lastSeenAt");
