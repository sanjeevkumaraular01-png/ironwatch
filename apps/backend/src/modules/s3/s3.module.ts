import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { tmpdir } from 'os';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { S3BackupProcessor } from './s3-backup.processor';
import { S3BackupService } from './s3-backup.service';
import { S3InstallService } from './s3-install.service';
import { S3OpsService } from './s3-ops.service';
import { S3Controller } from './s3.controller';
import { S3ShareController } from './s3-share.controller';
import { S3Service } from './s3.service';

/** S3 Workspace: object storage (SeaweedFS) managed through IronWatch. */
@Module({
  imports: [
    AuditModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 's3-backup' }),
    // Uploads land in a temp file and are streamed to the engine in parts, then removed
    MulterModule.register({
      storage: diskStorage({ destination: tmpdir(), filename: (_req, file, cb) => cb(null, `iw-s3-${Date.now()}-${Math.random().toString(36).slice(2)}-${file.originalname.replace(/[^\w.-]+/g, '_').slice(0, 80)}`) }),
      limits: { fileSize: 5 * 1024 * 1024 * 1024 }, // 5 GB per file through the browser
    }),
  ],
  controllers: [S3Controller, S3ShareController],
  providers: [S3Service, S3OpsService, S3BackupService, S3BackupProcessor, S3InstallService],
  exports: [S3Service],
})
export class S3Module {}
