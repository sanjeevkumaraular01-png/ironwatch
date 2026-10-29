import { Module } from '@nestjs/common';
import { KvmModule } from '../kvm/kvm.module';
import { AssetsModule } from '../assets/assets.module';
import { BrowserConsoleController } from './browser-console.controller';
import { BrowserConsoleService } from './browser-console.service';

@Module({
  imports: [KvmModule, AssetsModule],
  controllers: [BrowserConsoleController],
  providers: [BrowserConsoleService],
  exports: [BrowserConsoleService],
})
export class BrowserConsoleModule {}
