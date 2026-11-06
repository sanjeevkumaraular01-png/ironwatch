import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DiscoveryService } from './discovery.service';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryProcessor } from './discovery.processor';
import { AssetsModule } from '../assets/assets.module';
import { AgentsModule } from '../agents/agents.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'discovery' }),
    AssetsModule,
    AgentsModule,
    NotificationsModule,
  ],
  controllers: [DiscoveryController],
  providers: [DiscoveryService, DiscoveryProcessor],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
