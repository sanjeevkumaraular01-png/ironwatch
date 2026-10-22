import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { SystemController } from './system.controller';
import { JobsService } from './jobs.service';
import { SystemLogService } from './system-log.service';
import { ChecklistService } from './checklist.service';

/** Tools: background jobs, error log and security checklist. */
@Module({
  imports: [BullModule.registerQueue({ name: 'monitoring' }, { name: 'discovery' }, { name: 'firmware' })],
  controllers: [SystemController],
  providers: [JobsService, SystemLogService, ChecklistService],
  exports: [ChecklistService],
})
export class SystemModule {}
