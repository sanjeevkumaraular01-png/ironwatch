-- AlterTable
ALTER TABLE "asset_credentials" ADD COLUMN     "lastRotatedAt" TIMESTAMP(3),
ADD COLUMN     "rotationError" TEXT,
ADD COLUMN     "rotationStatus" TEXT;

-- CreateTable
CREATE TABLE "credential_history" (
    "id" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credential_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credential_history_credentialId_createdAt_idx" ON "credential_history"("credentialId", "createdAt");

-- CreateIndex
CREATE INDEX "credential_history_expiresAt_idx" ON "credential_history"("expiresAt");

-- AddForeignKey
ALTER TABLE "credential_history" ADD CONSTRAINT "credential_history_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "asset_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

