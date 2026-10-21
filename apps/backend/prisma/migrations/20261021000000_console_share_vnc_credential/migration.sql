-- AlterEnum
ALTER TYPE "CredentialType" ADD VALUE 'VNC';

-- CreateTable
CREATE TABLE "console_shares" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "createdById" TEXT,
    "tokenHash" TEXT NOT NULL,
    "openBy" TIMESTAMP(3) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "firstOpenedAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "endedReason" TEXT,
    "openCount" INTEGER NOT NULL DEFAULT 0,
    "lastClientIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "console_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "console_shares_tokenHash_key" ON "console_shares"("tokenHash");

-- CreateIndex
CREATE INDEX "console_shares_assetId_createdAt_idx" ON "console_shares"("assetId", "createdAt");

-- CreateIndex
CREATE INDEX "console_shares_status_idx" ON "console_shares"("status");

-- AddForeignKey
ALTER TABLE "console_shares" ADD CONSTRAINT "console_shares_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

