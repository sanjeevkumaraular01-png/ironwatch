-- S3 Workspace moved to its own product (Webyne S3 Workspace): its tables leave this database.
DROP TABLE IF EXISTS "s3_grants";
DROP TABLE IF EXISTS "s3_share_links";
DROP TABLE IF EXISTS "s3_backup_runs";
DROP TABLE IF EXISTS "s3_backups";
DROP TABLE IF EXISTS "s3_usage_daily";
DROP TABLE IF EXISTS "s3_access_keys";
DROP TABLE IF EXISTS "s3_buckets";
DROP TABLE IF EXISTS "s3_storage_targets";
DROP TABLE IF EXISTS "s3_nodes";
