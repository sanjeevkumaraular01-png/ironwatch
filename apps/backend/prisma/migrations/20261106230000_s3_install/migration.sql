-- S3 Workspace: nodes installed through the DC agent carry their install state, log and data directories
ALTER TABLE "s3_nodes" ADD COLUMN     "installState" TEXT,
ADD COLUMN     "installLog" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "dataDirs" JSONB NOT NULL DEFAULT '[]';
