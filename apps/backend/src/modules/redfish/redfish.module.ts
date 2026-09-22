import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { RedfishService } from './redfish.service';
import { RedfishController } from './redfish.controller';
import { AssetsModule } from '../assets/assets.module';

@Module({
  imports: [
    HttpModule.register({ timeout: 15000 }),
    AssetsModule,
  ],
  controllers: [RedfishController],
  providers: [RedfishService],
  exports: [RedfishService],
})
export class RedfishModule {}
