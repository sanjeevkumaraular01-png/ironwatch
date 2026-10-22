-- AlterTable
ALTER TABLE "access_policies" ADD COLUMN     "groupId" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "staff_groups" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_group_members" (
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_group_members_pkey" PRIMARY KEY ("groupId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_groups_organizationId_name_key" ON "staff_groups"("organizationId", "name");

-- CreateIndex
CREATE INDEX "staff_group_members_userId_idx" ON "staff_group_members"("userId");

-- CreateIndex
CREATE INDEX "access_policies_groupId_idx" ON "access_policies"("groupId");

-- AddForeignKey
ALTER TABLE "access_policies" ADD CONSTRAINT "access_policies_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "staff_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_group_members" ADD CONSTRAINT "staff_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "staff_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

