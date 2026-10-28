import { Module } from '@nestjs/common';
import { KvmModule } from '../kvm/kvm.module';
import { BrowserConsoleController } from './browser-console.controller';
import { BrowserConsoleService } from './browser-console.service';

@Module({
  imports: [KvmModule],
  controllers: [BrowserConsoleController],
  providers: [BrowserConsoleService],
})
export class BrowserConsoleModule {}
