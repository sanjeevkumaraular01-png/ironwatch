-- CreateTable
CREATE TABLE "trusted_ips" (
    "id" TEXT NOT NULL,
    "cidr" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusted_ips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trusted_ips_cidr_key" ON "trusted_ips"("cidr");

