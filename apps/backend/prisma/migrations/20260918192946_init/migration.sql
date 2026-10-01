-- CreateEnum
CREATE TYPE "AuthProvider" AS ENUM ('LOCAL', 'LDAP', 'AD', 'SAML', 'OAUTH2');

-- CreateEnum
CREATE TYPE "OrgPlan" AS ENUM ('FREE', 'STARTER', 'PROFESSIONAL', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER');

-- CreateEnum
CREATE TYPE "TeamRole" AS ENUM ('LEAD', 'MEMBER');

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('SERVER', 'BMC', 'OPENBMC', 'IDRAC', 'ILO', 'VMWARE_HOST', 'PROXMOX_NODE', 'STORAGE', 'SWITCH', 'PDU', 'UPS', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('ONLINE', 'OFFLINE', 'MAINTENANCE', 'DEGRADED', 'CRITICAL', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CredentialType" AS ENUM ('IPMI', 'SSH', 'REDFISH', 'SNMP_V1', 'SNMP_V2C', 'SNMP_V3', 'VMWARE', 'PROXMOX', 'API_KEY');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'PAUSED');

-- CreateEnum
CREATE TYPE "DiscoveryProtocol" AS ENUM ('ICMP', 'ARP', 'SNMP', 'REDFISH', 'IPMI', 'SSH', 'HTTP', 'HTTPS');

-- CreateEnum
CREATE TYPE "MetricType" AS ENUM ('CPU_TEMP', 'INLET_TEMP', 'EXHAUST_TEMP', 'AMBIENT_TEMP', 'FAN_SPEED', 'VOLTAGE_12V', 'VOLTAGE_5V', 'VOLTAGE_3V3', 'POWER_USAGE', 'CPU_USAGE', 'MEMORY_USAGE', 'DISK_USAGE', 'NETWORK_IN', 'NETWORK_OUT', 'BATTERY_VOLTAGE', 'SYSTEM_WATTS');

-- CreateEnum
CREATE TYPE "LogSource" AS ENUM ('IPMI', 'REDFISH', 'SYSTEM', 'OPENBMC', 'AGENT', 'VMWARE', 'PROXMOX', 'SNMP');

-- CreateEnum
CREATE TYPE "LogSeverity" AS ENUM ('DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertCondition" AS ENUM ('GREATER_THAN', 'LESS_THAN', 'EQUALS', 'NOT_EQUALS', 'GREATER_THAN_OR_EQUAL', 'LESS_THAN_OR_EQUAL', 'STATUS_CHANGE', 'OFFLINE', 'THRESHOLD_BREACH');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'ERROR', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'SUPPRESSED');

-- CreateEnum
CREATE TYPE "ChannelType" AS ENUM ('EMAIL', 'SLACK', 'WEBHOOK', 'PAGERDUTY', 'TEAMS', 'OPSGENIE');

-- CreateEnum
CREATE TYPE "FirmwareStatus" AS ENUM ('PENDING', 'UPLOADING', 'VALIDATING', 'SCHEDULED', 'RUNNING', 'COMPLETED', 'FAILED', 'ROLLED_BACK', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProxmoxVmType" AS ENUM ('QEMU', 'LXC');

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('ISO', 'IMG', 'FLOPPY');

-- CreateEnum
CREATE TYPE "MountStatus" AS ENUM ('MOUNTING', 'MOUNTED', 'UNMOUNTING', 'UNMOUNTED', 'ERROR');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "avatarUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaSecret" TEXT,
    "mfaBackupCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastLoginAt" TIMESTAMP(3),
    "lastLoginIp" TEXT,
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "passwordResetToken" TEXT,
    "passwordResetExpiry" TIMESTAMP(3),
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "emailVerifyToken" TEXT,
    "authProvider" "AuthProvider" NOT NULL DEFAULT 'LOCAL',
    "externalId" TEXT,
    "preferences" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "logoUrl" TEXT,
    "website" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "plan" "OrgPlan" NOT NULL DEFAULT 'FREE',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "OrgRole" NOT NULL DEFAULT 'MEMBER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "invitedById" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_members" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "role" "TeamRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_teams" (
    "projectId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,

    CONSTRAINT "project_teams_pkey" PRIMARY KEY ("projectId","teamId")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "hostname" TEXT,
    "ipAddress" TEXT,
    "ipmiAddress" TEXT,
    "macAddress" TEXT,
    "vendor" TEXT,
    "model" TEXT,
    "serialNumber" TEXT,
    "partNumber" TEXT,
    "firmwareVersion" TEXT,
    "biosVersion" TEXT,
    "assetType" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'UNKNOWN',
    "osType" TEXT,
    "osVersion" TEXT,
    "location" TEXT,
    "datacenter" TEXT,
    "rack" TEXT,
    "rackUnit" TEXT,
    "rackPosition" INTEGER,
    "powerWatts" DOUBLE PRECISION,
    "notes" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "isManaged" BOOLEAN NOT NULL DEFAULT true,
    "managementUrl" TEXT,
    "lastSeenAt" TIMESTAMP(3),
    "discoveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_credentials" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "CredentialType" NOT NULL,
    "username" TEXT,
    "password" TEXT,
    "privateKey" TEXT,
    "port" INTEGER,
    "communityString" TEXT,
    "authProtocol" TEXT,
    "privProtocol" TEXT,
    "authPassword" TEXT,
    "privPassword" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_projects" (
    "assetId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "asset_projects_pkey" PRIMARY KEY ("assetId","projectId")
);

-- CreateTable
CREATE TABLE "ipmi_assets" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "bmcVersion" TEXT,
    "powerState" TEXT,
    "bootDevice" TEXT,
    "chassisStatus" JSONB,
    "lastPowerOnAt" TIMESTAMP(3),
    "lastPowerOffAt" TIMESTAMP(3),
    "lastPollAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ipmi_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "redfish_assets" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "redfishVersion" TEXT,
    "systemId" TEXT,
    "managerId" TEXT,
    "chassisId" TEXT,
    "powerState" TEXT,
    "healthStatus" TEXT,
    "biosVersion" TEXT,
    "processorSummary" JSONB,
    "memorySummary" JSONB,
    "networkInterfaces" JSONB,
    "storage" JSONB,
    "lastPollAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "redfish_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vmware_hosts" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "vcenterUrl" TEXT,
    "hostMoId" TEXT,
    "esxiVersion" TEXT,
    "buildNumber" TEXT,
    "cpuMhz" INTEGER,
    "numCpuCores" INTEGER,
    "numCpuPkgs" INTEGER,
    "numCpuThreads" INTEGER,
    "memorySize" BIGINT,
    "connectionState" TEXT,
    "powerState" TEXT,
    "maintenanceMode" BOOLEAN NOT NULL DEFAULT false,
    "overallStatus" TEXT,
    "datastores" JSONB,
    "networks" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vmware_hosts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vmware_vms" (
    "id" TEXT NOT NULL,
    "hostId" TEXT,
    "vmMoId" TEXT,
    "name" TEXT NOT NULL,
    "guestOs" TEXT,
    "guestOsId" TEXT,
    "powerState" TEXT,
    "connectionState" TEXT,
    "cpuCount" INTEGER,
    "memoryMB" INTEGER,
    "diskGB" DOUBLE PRECISION,
    "ipAddress" TEXT,
    "ipAddresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "toolsStatus" TEXT,
    "toolsVersion" TEXT,
    "numSnapshots" INTEGER DEFAULT 0,
    "overallStatus" TEXT,
    "annotation" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vmware_vms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proxmox_clusters" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "apiUrl" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 8006,
    "verifySsl" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "proxmox_clusters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proxmox_nodes" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "clusterId" TEXT,
    "nodeName" TEXT NOT NULL,
    "status" TEXT,
    "cpuCount" INTEGER,
    "cpuUsage" DOUBLE PRECISION,
    "totalMemory" BIGINT,
    "usedMemory" BIGINT,
    "totalDisk" BIGINT,
    "usedDisk" BIGINT,
    "pveVersion" TEXT,
    "kernelVersion" TEXT,
    "uptime" BIGINT,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "proxmox_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proxmox_vms" (
    "id" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "vmId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "vmType" "ProxmoxVmType" NOT NULL DEFAULT 'QEMU',
    "status" TEXT,
    "cpuCount" INTEGER,
    "cpuUsage" DOUBLE PRECISION,
    "memoryMB" INTEGER,
    "memoryUsage" DOUBLE PRECISION,
    "diskGB" DOUBLE PRECISION,
    "ipAddress" TEXT,
    "osType" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "template" BOOLEAN NOT NULL DEFAULT false,
    "uptime" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "proxmox_vms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discovery_jobs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cidrRange" TEXT NOT NULL,
    "protocols" "DiscoveryProtocol"[] DEFAULT ARRAY[]::"DiscoveryProtocol"[],
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "scheduleCron" TEXT,
    "isScheduled" BOOLEAN NOT NULL DEFAULT false,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "totalHosts" INTEGER,
    "discoveredHosts" INTEGER,
    "errorMessage" TEXT,
    "options" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "discovery_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discovery_results" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "ipAddress" TEXT NOT NULL,
    "hostname" TEXT,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "responseTimeMs" INTEGER,
    "detectedType" "AssetType",
    "vendor" TEXT,
    "model" TEXT,
    "openPorts" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "protocols" JSONB NOT NULL DEFAULT '{}',
    "rawData" JSONB NOT NULL DEFAULT '{}',
    "importedAssetId" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "discovery_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "metric_readings" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "metricType" "MetricType" NOT NULL,
    "name" TEXT,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT,
    "status" TEXT,
    "labels" JSONB NOT NULL DEFAULT '{}',
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metric_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_logs" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "source" "LogSource" NOT NULL,
    "severity" "LogSeverity" NOT NULL DEFAULT 'INFO',
    "eventId" TEXT,
    "message" TEXT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "rawData" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_rules" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "metricType" "MetricType",
    "condition" "AlertCondition" NOT NULL,
    "threshold" DOUBLE PRECISION,
    "thresholdUpper" DOUBLE PRECISION,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'WARNING',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "channelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assetFilters" JSONB NOT NULL DEFAULT '{}',
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 30,
    "evaluationWindow" INTEGER NOT NULL DEFAULT 5,
    "notifyOnResolve" BOOLEAN NOT NULL DEFAULT true,
    "lastEvaluatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alert_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_events" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "message" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "threshold" DOUBLE PRECISION,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "notificationSent" BOOLEAN NOT NULL DEFAULT false,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alert_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_channels" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ChannelType" NOT NULL,
    "config" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "testSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alert_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "firmware_updates" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "targetVersion" TEXT NOT NULL,
    "currentVersion" TEXT,
    "filename" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileSize" BIGINT,
    "checksum" TEXT,
    "checksumAlgo" TEXT DEFAULT 'sha256',
    "component" TEXT,
    "status" "FirmwareStatus" NOT NULL DEFAULT 'PENDING',
    "scheduledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "rollbackVersion" TEXT,
    "progress" INTEGER DEFAULT 0,
    "jobId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "firmware_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "virtual_media_library" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "filename" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "checksum" TEXT,
    "mediaType" "MediaType" NOT NULL DEFAULT 'ISO',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "virtual_media_library_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "virtual_media_mounts" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "status" "MountStatus" NOT NULL DEFAULT 'MOUNTING',
    "mountedAt" TIMESTAMP(3),
    "unmountedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "virtual_media_mounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "orgId" TEXT,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "resourceId" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "oldValue" JSONB,
    "newValue" JSONB,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'success',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_username_idx" ON "users"("username");

-- CreateIndex
CREATE INDEX "users_authProvider_idx" ON "users"("authProvider");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "sessions_token_idx" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE INDEX "refresh_tokens_tokenHash_idx" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_idx" ON "refresh_tokens"("family");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organizations_slug_idx" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organization_members_organizationId_idx" ON "organization_members"("organizationId");

-- CreateIndex
CREATE INDEX "organization_members_userId_idx" ON "organization_members"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organizationId_userId_key" ON "organization_members"("organizationId", "userId");

-- CreateIndex
CREATE INDEX "teams_organizationId_idx" ON "teams"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "team_members_teamId_memberId_key" ON "team_members"("teamId", "memberId");

-- CreateIndex
CREATE INDEX "projects_organizationId_idx" ON "projects"("organizationId");

-- CreateIndex
CREATE INDEX "assets_organizationId_idx" ON "assets"("organizationId");

-- CreateIndex
CREATE INDEX "assets_ipAddress_idx" ON "assets"("ipAddress");

-- CreateIndex
CREATE INDEX "assets_assetType_idx" ON "assets"("assetType");

-- CreateIndex
CREATE INDEX "assets_status_idx" ON "assets"("status");

-- CreateIndex
CREATE INDEX "assets_hostname_idx" ON "assets"("hostname");

-- CreateIndex
CREATE INDEX "asset_credentials_assetId_idx" ON "asset_credentials"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "ipmi_assets_assetId_key" ON "ipmi_assets"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "redfish_assets_assetId_key" ON "redfish_assets"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "vmware_hosts_assetId_key" ON "vmware_hosts"("assetId");

-- CreateIndex
CREATE INDEX "vmware_vms_hostId_idx" ON "vmware_vms"("hostId");

-- CreateIndex
CREATE INDEX "proxmox_clusters_organizationId_idx" ON "proxmox_clusters"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "proxmox_nodes_assetId_key" ON "proxmox_nodes"("assetId");

-- CreateIndex
CREATE INDEX "proxmox_vms_nodeId_idx" ON "proxmox_vms"("nodeId");

-- CreateIndex
CREATE UNIQUE INDEX "proxmox_vms_nodeId_vmId_key" ON "proxmox_vms"("nodeId", "vmId");

-- CreateIndex
CREATE INDEX "discovery_jobs_organizationId_idx" ON "discovery_jobs"("organizationId");

-- CreateIndex
CREATE INDEX "discovery_jobs_status_idx" ON "discovery_jobs"("status");

-- CreateIndex
CREATE INDEX "discovery_results_jobId_idx" ON "discovery_results"("jobId");

-- CreateIndex
CREATE INDEX "discovery_results_ipAddress_idx" ON "discovery_results"("ipAddress");

-- CreateIndex
CREATE INDEX "metric_readings_assetId_idx" ON "metric_readings"("assetId");

-- CreateIndex
CREATE INDEX "metric_readings_metricType_idx" ON "metric_readings"("metricType");

-- CreateIndex
CREATE INDEX "metric_readings_timestamp_idx" ON "metric_readings"("timestamp");

-- CreateIndex
CREATE INDEX "metric_readings_assetId_metricType_timestamp_idx" ON "metric_readings"("assetId", "metricType", "timestamp");

-- CreateIndex
CREATE INDEX "event_logs_assetId_idx" ON "event_logs"("assetId");

-- CreateIndex
CREATE INDEX "event_logs_source_idx" ON "event_logs"("source");

-- CreateIndex
CREATE INDEX "event_logs_severity_idx" ON "event_logs"("severity");

-- CreateIndex
CREATE INDEX "event_logs_occurredAt_idx" ON "event_logs"("occurredAt");

-- CreateIndex
CREATE INDEX "alert_rules_organizationId_idx" ON "alert_rules"("organizationId");

-- CreateIndex
CREATE INDEX "alert_rules_isActive_idx" ON "alert_rules"("isActive");

-- CreateIndex
CREATE INDEX "alert_events_ruleId_idx" ON "alert_events"("ruleId");

-- CreateIndex
CREATE INDEX "alert_events_assetId_idx" ON "alert_events"("assetId");

-- CreateIndex
CREATE INDEX "alert_events_status_idx" ON "alert_events"("status");

-- CreateIndex
CREATE INDEX "alert_events_severity_idx" ON "alert_events"("severity");

-- CreateIndex
CREATE INDEX "alert_events_createdAt_idx" ON "alert_events"("createdAt");

-- CreateIndex
CREATE INDEX "alert_channels_organizationId_idx" ON "alert_channels"("organizationId");

-- CreateIndex
CREATE INDEX "firmware_updates_assetId_idx" ON "firmware_updates"("assetId");

-- CreateIndex
CREATE INDEX "firmware_updates_status_idx" ON "firmware_updates"("status");

-- CreateIndex
CREATE INDEX "virtual_media_library_organizationId_idx" ON "virtual_media_library"("organizationId");

-- CreateIndex
CREATE INDEX "virtual_media_mounts_mediaId_idx" ON "virtual_media_mounts"("mediaId");

-- CreateIndex
CREATE INDEX "virtual_media_mounts_assetId_idx" ON "virtual_media_mounts"("assetId");

-- CreateIndex
CREATE INDEX "audit_logs_userId_idx" ON "audit_logs"("userId");

-- CreateIndex
CREATE INDEX "audit_logs_orgId_idx" ON "audit_logs"("orgId");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- CreateIndex
CREATE INDEX "audit_logs_resource_idx" ON "audit_logs"("resource");

-- CreateIndex
CREATE INDEX "audit_logs_resourceId_idx" ON "audit_logs"("resourceId");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "organization_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_teams" ADD CONSTRAINT "project_teams_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_teams" ADD CONSTRAINT "project_teams_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_credentials" ADD CONSTRAINT "asset_credentials_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_projects" ADD CONSTRAINT "asset_projects_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_projects" ADD CONSTRAINT "asset_projects_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ipmi_assets" ADD CONSTRAINT "ipmi_assets_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redfish_assets" ADD CONSTRAINT "redfish_assets_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vmware_hosts" ADD CONSTRAINT "vmware_hosts_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vmware_vms" ADD CONSTRAINT "vmware_vms_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "vmware_hosts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proxmox_clusters" ADD CONSTRAINT "proxmox_clusters_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proxmox_nodes" ADD CONSTRAINT "proxmox_nodes_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proxmox_nodes" ADD CONSTRAINT "proxmox_nodes_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "proxmox_clusters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proxmox_vms" ADD CONSTRAINT "proxmox_vms_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "proxmox_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovery_jobs" ADD CONSTRAINT "discovery_jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovery_jobs" ADD CONSTRAINT "discovery_jobs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovery_results" ADD CONSTRAINT "discovery_results_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "discovery_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "metric_readings" ADD CONSTRAINT "metric_readings_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_logs" ADD CONSTRAINT "event_logs_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_channels" ADD CONSTRAINT "alert_channels_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_channels" ADD CONSTRAINT "alert_channels_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "firmware_updates" ADD CONSTRAINT "firmware_updates_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "firmware_updates" ADD CONSTRAINT "firmware_updates_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "virtual_media_library" ADD CONSTRAINT "virtual_media_library_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "virtual_media_mounts" ADD CONSTRAINT "virtual_media_mounts_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "virtual_media_library"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "virtual_media_mounts" ADD CONSTRAINT "virtual_media_mounts_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
