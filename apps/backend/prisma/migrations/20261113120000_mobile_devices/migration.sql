-- Phones with the IronWatch app that get alerts through Firebase Cloud Messaging.
CREATE TABLE "mobile_devices" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'android',
    "deviceName" TEXT,
    "appVersion" TEXT,
    "minSeverity" TEXT NOT NULL DEFAULT 'WARNING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSentAt" TIMESTAMP(3),
    CONSTRAINT "mobile_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "mobile_devices_token_key" ON "mobile_devices"("token");
CREATE INDEX "mobile_devices_organizationId_idx" ON "mobile_devices"("organizationId");
CREATE INDEX "mobile_devices_userId_idx" ON "mobile_devices"("userId");
ALTER TABLE "mobile_devices" ADD CONSTRAINT "mobile_devices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mobile_devices" ADD CONSTRAINT "mobile_devices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
