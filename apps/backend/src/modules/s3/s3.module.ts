import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { tmpdir } from 'os';
import { AuditModule } from '../audit/audit.module';
import { S3Controller } from './s3.controller';
import { S3ShareController } from './s3-share.controller';
import { S3Service } from './s3.service';

/** S3 Workspace: object storage (SeaweedFS) managed through IronWatch. */
@Module({
  imports: [
    AuditModule,
    // Uploads land in a temp file and are streamed to the engine in parts, then removed
    MulterModule.register({
      storage: diskStorage({ destination: tmpdir(), filename: (_req, file, cb) => cb(null, `iw-s3-${Date.now()}-${Math.random().toString(36).slice(2)}-${file.originalname.replace(/[^\w.-]+/g, '_').slice(0, 80)}`) }),
      limits: { fileSize: 5 * 1024 * 1024 * 1024 }, // 5 GB per file through the browser
    }),
  ],
  controllers: [S3Controller, S3ShareController],
  providers: [S3Service],
  exports: [S3Service],
})
export class S3Module {}
