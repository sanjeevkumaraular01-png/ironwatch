-- AlterEnum
ALTER TYPE "CredentialType" ADD VALUE 'EAPI';

-- CreateTable
CREATE TABLE "switch_states" (
    "assetId" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "system" JSONB NOT NULL DEFAULT '{}',
    "ports" JSONB NOT NULL DEFAULT '[]',
    "environment" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,

    CONSTRAINT "switch_states_pkey" PRIMARY KEY ("assetId")
);

-- CreateTable
CREATE TABLE "port_samples" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "port" TEXT NOT NULL,
    "inBps" DOUBLE PRECISION NOT NULL,
    "outBps" DOUBLE PRECISION NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "port_samples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "port_samples_assetId_port_at_idx" ON "port_samples"("assetId", "port", "at");

-- CreateIndex
CREATE INDEX "port_samples_at_idx" ON "port_samples"("at");

-- AddForeignKey
ALTER TABLE "switch_states" ADD CONSTRAINT "switch_states_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "port_samples" ADD CONSTRAINT "port_samples_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

