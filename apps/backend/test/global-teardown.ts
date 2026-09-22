import { PrismaClient } from '@prisma/client';

export default async function globalTeardown() {
  if (process.env.NODE_ENV !== 'test') return;

  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.DATABASE_URL } },
  });

  try {
    await prisma.$executeRaw`TRUNCATE TABLE
      "AuditLog", "AlertEvent", "AlertRule", "AlertChannel",
      "MetricReading", "EventLog", "FirmwareUpdate",
      "VirtualMediaMount", "VirtualMediaLibrary",
      "DiscoveryResult", "DiscoveryJob",
      "AssetCredential", "AssetProject",
      "IpmiAsset", "RedfishAsset",
      "VMwareVM", "VMwareHost",
      "ProxmoxVM", "ProxmoxNode", "ProxmoxCluster",
      "Asset", "ProjectTeam", "Project",
      "TeamMember", "Team",
      "OrganizationMember", "Organization",
      "RefreshToken", "Session", "User"
      CASCADE`;
  } finally {
    await prisma.$disconnect();
  }
}
