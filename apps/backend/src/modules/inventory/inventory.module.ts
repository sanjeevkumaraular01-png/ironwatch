import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MaintenanceModule } from '../maintenance/maintenance.module';
import { HardwareAlertsService } from './hardware-alerts.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { FleetController } from './fleet/fleet.controller';
import { FleetService } from './fleet/fleet.service';

@Module({
  imports: [AssetsModule, RedfishModule, NotificationsModule, MaintenanceModule],
  controllers: [InventoryController, FleetController],
  providers: [InventoryService, FleetService, HardwareAlertsService],
  exports: [InventoryService],
})
export class InventoryModule {}
