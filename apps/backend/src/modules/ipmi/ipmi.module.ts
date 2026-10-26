import { Module } from '@nestjs/common';
import { IpmiService } from './ipmi.service';
import { BmcReadCache } from './bmc-read-cache';
import { IpmiController } from './ipmi.controller';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';

@Module({
  imports: [AssetsModule, RedfishModule],
  controllers: [IpmiController],
  providers: [IpmiService, BmcReadCache],
  exports: [IpmiService],
})
export class IpmiModule {}
