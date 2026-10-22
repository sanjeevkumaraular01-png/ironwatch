import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { LocationsModule } from '../locations/locations.module';
import { SystemModule } from '../system/system.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

/** The command-center overview. */
@Module({
  imports: [AgentsModule, LocationsModule, SystemModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
