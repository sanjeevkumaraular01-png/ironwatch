import { Module } from '@nestjs/common';
import { AlertingService } from './alerting.service';
import { AlertEngineService } from './alert-engine.service';
import { AlertingController } from './alerting.controller';
import { AssetsModule } from '../assets/assets.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MaintenanceModule } from '../maintenance/maintenance.module';

@Module({
  imports: [AssetsModule, NotificationsModule, MaintenanceModule],
  controllers: [AlertingController],
  providers: [AlertingService, AlertEngineService],
  exports: [AlertingService, AlertEngineService],
})
export class AlertingModule {}
