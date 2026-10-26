import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { AgentsModule } from '../agents/agents.module';
import { SwitchesController } from './switches.controller';
import { SwitchesService } from './switches.service';

/** Network switches (Arista eAPI). */
@Module({
  imports: [AssetsModule, AgentsModule],
  controllers: [SwitchesController],
  providers: [SwitchesService],
})
export class SwitchesModule {}
