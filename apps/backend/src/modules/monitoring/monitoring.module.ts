import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MonitoringService } from './monitoring.service';
import { MonitoringController } from './monitoring.controller';
import { MonitoringProcessor } from './monitoring.processor';
import { MonitoringScheduler } from './monitoring.scheduler';
import { AssetsModule } from '../assets/assets.module';
import { IpmiModule } from '../ipmi/ipmi.module';
import { RedfishModule } from '../redfish/redfish.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AlertingModule } from '../alerting/alerting.module';
import { ProxmoxModule } from '../proxmox/proxmox.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'monitoring' }),
    AssetsModule,
    IpmiModule,
    RedfishModule,
    InventoryModule,
    AlertingModule,
    ProxmoxModule,
  ],
  controllers: [MonitoringController],
  providers: [MonitoringService, MonitoringProcessor, MonitoringScheduler],
  exports: [MonitoringService],
})
export class MonitoringModule {}
