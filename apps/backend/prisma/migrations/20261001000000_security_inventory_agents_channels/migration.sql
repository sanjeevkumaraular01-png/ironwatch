-- CreateEnum
CREATE TYPE "SecuritySource" AS ENUM ('IRONWATCH', 'BMC');

-- CreateEnum
CREATE TYPE "SecurityEventType" AS ENUM ('LOGIN_FAILED', 'LOGIN_LOCKED', 'BRUTE_FORCE', 'PASSWORD_SPRAY', 'DISTRIBUTED_ATTACK', 'API_SCAN', 'BLOCKED_REQUEST', 'BMC_LOGIN_FAILED', 'BMC_LOGIN_SUCCESS', 'BMC_BRUTE_FORCE', 'BMC_SUSPICIOUS_LOGIN', 'IP_BLOCKED', 'IP_UNBLOCKED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ChannelType" ADD VALUE 'TELEGRAM';
ALTER TYPE "ChannelType" ADD VALUE 'WHATSAPP';

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "agentId" TEXT;

-- CreateTable
CREATE TABLE "security_events" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "assetId" TEXT,
    "source" "SecuritySource" NOT NULL,
    "type" "SecurityEventType" NOT NULL,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'INFO',
    "sourceIp" TEXT,
    "target" TEXT,
    "userAgent" TEXT,
    "message" TEXT NOT NULL,
    "dedupKey" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blocked_ips" (
    "id" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'manual',
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blocked_ips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_intel" (
    "ip" TEXT NOT NULL,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "reverseDns" TEXT,
    "networkName" TEXT,
    "org" TEXT,
    "country" TEXT,
    "cidr" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ip_intel_pkey" PRIMARY KEY ("ip")
);

-- CreateTable
CREATE TABLE "hardware_inventory" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "errors" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "hardware_inventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT,
    "tokenHash" TEXT NOT NULL,
    "allowedNetworks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" TEXT,
    "hostname" TEXT,
    "remoteIp" TEXT,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "security_events_dedupKey_key" ON "security_events"("dedupKey");

-- CreateIndex
CREATE INDEX "security_events_sourceIp_occurredAt_idx" ON "security_events"("sourceIp", "occurredAt");

-- CreateIndex
CREATE INDEX "security_events_type_occurredAt_idx" ON "security_events"("type", "occurredAt");

-- CreateIndex
CREATE INDEX "security_events_organizationId_occurredAt_idx" ON "security_events"("organizationId", "occurredAt");

-- CreateIndex
CREATE INDEX "security_events_assetId_idx" ON "security_events"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "blocked_ips_ip_key" ON "blocked_ips"("ip");

-- CreateIndex
CREATE UNIQUE INDEX "hardware_inventory_assetId_key" ON "hardware_inventory"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "agents_tokenHash_key" ON "agents"("tokenHash");

-- CreateIndex
CREATE INDEX "agents_organizationId_idx" ON "agents"("organizationId");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hardware_inventory" ADD CONSTRAINT "hardware_inventory_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

