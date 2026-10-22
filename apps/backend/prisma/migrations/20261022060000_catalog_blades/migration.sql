-- AlterEnum
ALTER TYPE "AssetType" ADD VALUE 'BLADE_CHASSIS';

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "customFields" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "slot" TEXT;

-- CreateTable
CREATE TABLE "device_models" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "type" "AssetType" NOT NULL DEFAULT 'SERVER',
    "heightU" INTEGER,
    "powerWatts" INTEGER,
    "bladeSlots" INTEGER,
    "networkPorts" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_fields" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "appliesTo" "AssetType"[] DEFAULT ARRAY[]::"AssetType"[],
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_fields_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_models_organizationId_vendor_model_key" ON "device_models"("organizationId", "vendor", "model");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_organizationId_key_key" ON "custom_fields"("organizationId", "key");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

