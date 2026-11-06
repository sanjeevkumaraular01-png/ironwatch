-- A grant belongs to an access key (applications) or to a portal user (people)
ALTER TABLE "s3_grants" ALTER COLUMN "keyId" DROP NOT NULL;
ALTER TABLE "s3_grants" ADD COLUMN     "userId" TEXT;

-- CreateIndex
CREATE INDEX "s3_grants_userId_idx" ON "s3_grants"("userId");
