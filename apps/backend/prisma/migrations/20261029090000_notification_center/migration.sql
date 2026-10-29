-- AlterTable
ALTER TABLE "users" ADD COLUMN     "notificationsSeenAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "app_notifications" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "assetId" TEXT,
    "assetHostname" TEXT,
    "link" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_notification_reads" (
    "userId" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_notification_reads_pkey" PRIMARY KEY ("userId","notificationId")
);

-- CreateIndex
CREATE INDEX "app_notifications_organizationId_createdAt_idx" ON "app_notifications"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "app_notifications_createdAt_idx" ON "app_notifications"("createdAt");

-- CreateIndex
CREATE INDEX "app_notification_reads_notificationId_idx" ON "app_notification_reads"("notificationId");

-- AddForeignKey
ALTER TABLE "app_notification_reads" ADD CONSTRAINT "app_notification_reads_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "app_notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
