import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { BackupJobData, S3BackupService } from './s3-backup.service';

/** One backup or restore at a time: the copies are streamed object by object. */
@Processor('s3-backup', { concurrency: 1 })
export class S3BackupProcessor extends WorkerHost {
  constructor(private readonly backups: S3BackupService) {
    super();
  }

  process(job: Job<BackupJobData>) {
    return this.backups.execute(job.data);
  }
}
