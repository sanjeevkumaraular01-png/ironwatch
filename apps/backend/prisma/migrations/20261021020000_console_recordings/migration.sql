-- CreateTable
CREATE TABLE "console_recordings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "openedBy" TEXT NOT NULL,
    "clientIp" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "fileName" TEXT NOT NULL,

    CONSTRAINT "console_recordings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "console_recordings_assetId_startedAt_idx" ON "console_recordings"("assetId", "startedAt");

-- CreateIndex
CREATE INDEX "console_recordings_startedAt_idx" ON "console_recordings"("startedAt");

-- AddForeignKey
ALTER TABLE "console_recordings" ADD CONSTRAINT "console_recordings_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

