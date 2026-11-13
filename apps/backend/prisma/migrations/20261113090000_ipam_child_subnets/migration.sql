-- IP blocks can sit inside other managed blocks (child subnets).
ALTER TABLE "subnets" ADD COLUMN "parentId" TEXT;
CREATE INDEX "subnets_parentId_idx" ON "subnets"("parentId");
ALTER TABLE "subnets" ADD CONSTRAINT "subnets_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "subnets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
