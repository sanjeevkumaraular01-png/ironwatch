import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';
import { ClientAccessController } from './client-access.controller';
import { ClientAccessService } from './client-access.service';

/** Short-lived BMC users for customers (e.g. 5-minute iDRAC console access), removed automatically. */
@Module({
  imports: [AssetsModule, RedfishModule],
  controllers: [ClientAccessController],
  providers: [ClientAccessService],
  exports: [ClientAccessService],
})
export class ClientAccessModule {}
