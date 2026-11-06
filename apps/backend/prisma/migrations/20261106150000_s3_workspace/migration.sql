-- S3 Workspace: nodes (S3 engines), storage targets (disks), buckets, access keys, grants, share links

-- CreateTable
CREATE TABLE "s3_nodes" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "s3Url" TEXT NOT NULL,
    "filerUrl" TEXT NOT NULL,
    "masterUrl" TEXT,
    "iamUrl" TEXT,
    "engine" TEXT NOT NULL DEFAULT 'seaweedfs',
    "engineVersion" TEXT,
    "adminAccessKey" TEXT NOT NULL,
    "adminSecretKey" TEXT NOT NULL,
    "agentId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "lastSeenAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "s3_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_storage_targets" (
    "id" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "diskType" TEXT NOT NULL,
    "path" TEXT,
    "capacityBytes" BIGINT,
    "usedBytes" BIGINT,
    "state" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "s3_storage_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_buckets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "targetId" TEXT,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'CREATING',
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "objectCount" INTEGER NOT NULL DEFAULT 0,
    "versioning" BOOLEAN NOT NULL DEFAULT false,
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "s3_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_access_keys" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accessKey" TEXT NOT NULL,
    "secretKey" TEXT NOT NULL,
    "engineUser" TEXT NOT NULL,
    "createdById" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "s3_access_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_grants" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bucketId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "s3_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_share_links" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bucketId" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "passwordHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "s3_share_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "s3_nodes_organizationId_idx" ON "s3_nodes"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "s3_storage_targets_nodeId_diskType_key" ON "s3_storage_targets"("nodeId", "diskType");

-- CreateIndex
CREATE UNIQUE INDEX "s3_buckets_nodeId_name_key" ON "s3_buckets"("nodeId", "name");

-- CreateIndex
CREATE INDEX "s3_buckets_organizationId_idx" ON "s3_buckets"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "s3_access_keys_accessKey_key" ON "s3_access_keys"("accessKey");

-- CreateIndex
CREATE INDEX "s3_access_keys_organizationId_idx" ON "s3_access_keys"("organizationId");

-- CreateIndex
CREATE INDEX "s3_grants_bucketId_idx" ON "s3_grants"("bucketId");

-- CreateIndex
CREATE INDEX "s3_grants_keyId_idx" ON "s3_grants"("keyId");

-- CreateIndex
CREATE UNIQUE INDEX "s3_share_links_token_key" ON "s3_share_links"("token");

-- CreateIndex
CREATE INDEX "s3_share_links_organizationId_idx" ON "s3_share_links"("organizationId");

-- AddForeignKey
ALTER TABLE "s3_storage_targets" ADD CONSTRAINT "s3_storage_targets_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "s3_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_buckets" ADD CONSTRAINT "s3_buckets_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "s3_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_buckets" ADD CONSTRAINT "s3_buckets_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "s3_storage_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_access_keys" ADD CONSTRAINT "s3_access_keys_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "s3_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_grants" ADD CONSTRAINT "s3_grants_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "s3_buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_grants" ADD CONSTRAINT "s3_grants_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "s3_access_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_share_links" ADD CONSTRAINT "s3_share_links_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "s3_buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
