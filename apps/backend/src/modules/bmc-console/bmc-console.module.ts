import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { BmcConsoleController } from './bmc-console.controller';
import { BmcConsoleService } from './bmc-console.service';
import { BmcConsoleProxy } from './bmc-console.proxy';

@Module({
  imports: [AssetsModule],
  controllers: [BmcConsoleController],
  providers: [BmcConsoleService, BmcConsoleProxy],
})
export class BmcConsoleModule {}
