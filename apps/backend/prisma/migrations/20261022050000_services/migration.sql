-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "serviceId" TEXT;

-- CreateTable
CREATE TABLE "services" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'DEDICATED',
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "externalRef" TEXT,
    "coloLocation" TEXT,
    "coloRack" TEXT,
    "coloUnits" INTEGER,
    "coloPowerKw" DOUBLE PRECISION,
    "price" DOUBLE PRECISION,
    "currency" TEXT DEFAULT 'INR',
    "billingCycle" TEXT,
    "notes" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "suspendedAt" TIMESTAMP(3),
    "suspendReason" TEXT,
    "terminatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_events" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "services_organizationId_status_idx" ON "services"("organizationId", "status");

-- CreateIndex
CREATE INDEX "services_customerId_idx" ON "services"("customerId");

-- CreateIndex
CREATE INDEX "services_organizationId_externalRef_idx" ON "services"("organizationId", "externalRef");

-- CreateIndex
CREATE UNIQUE INDEX "services_organizationId_number_key" ON "services"("organizationId", "number");

-- CreateIndex
CREATE INDEX "service_events_serviceId_createdAt_idx" ON "service_events"("serviceId", "createdAt");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

