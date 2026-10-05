import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { FleetController } from './fleet/fleet.controller';
import { FleetService } from './fleet/fleet.service';

@Module({
  imports: [AssetsModule, RedfishModule],
  controllers: [InventoryController, FleetController],
  providers: [InventoryService, FleetService],
  exports: [InventoryService],
})
export class InventoryModule {}
