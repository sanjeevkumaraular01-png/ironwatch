import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { DiscoveryService } from './discovery.service';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryProcessor } from './discovery.processor';
import { AssetsModule } from '../assets/assets.module';
import { SitesModule } from '../sites/sites.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'discovery' }),
    AssetsModule,
    SitesModule,
  ],
  controllers: [DiscoveryController],
  providers: [DiscoveryService, DiscoveryProcessor],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
