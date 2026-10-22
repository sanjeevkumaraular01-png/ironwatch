-- CreateTable
CREATE TABLE "locations" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "city" TEXT,
    "country" TEXT,
    "address" TEXT,
    "provider" TEXT,
    "powerCapacityKw" DOUBLE PRECISION,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "racks" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "room" TEXT,
    "heightU" INTEGER NOT NULL DEFAULT 42,
    "powerCapacityKw" DOUBLE PRECISION,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "racks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "locations_organizationId_name_key" ON "locations"("organizationId", "name");

-- CreateIndex
CREATE INDEX "racks_organizationId_idx" ON "racks"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "racks_locationId_name_key" ON "racks"("locationId", "name");

-- AddForeignKey
ALTER TABLE "racks" ADD CONSTRAINT "racks_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

