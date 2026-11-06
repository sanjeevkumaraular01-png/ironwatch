import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SystemController } from './system.controller';
import { JobsService } from './jobs.service';
import { SystemLogService } from './system-log.service';
import { ChecklistService } from './checklist.service';
import { HealthWatchService } from './health-watch.service';
import { AgentsModule } from '../agents/agents.module';
import { NotificationsModule } from '../notifications/notifications.module';

/** Tools: background jobs, error log, security checklist and IronWatch's own health. */
@Module({
  imports: [BullModule.registerQueue({ name: 'monitoring' }, { name: 'discovery' }, { name: 'firmware' }, { name: 's3-backup' }), AgentsModule, NotificationsModule],
  controllers: [SystemController],
  providers: [JobsService, SystemLogService, ChecklistService, HealthWatchService],
  exports: [ChecklistService],
})
export class SystemModule {}
