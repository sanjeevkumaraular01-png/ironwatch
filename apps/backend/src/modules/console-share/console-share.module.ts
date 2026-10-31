import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { KvmModule } from '../kvm/kvm.module';
import { BrowserConsoleModule } from '../browser-console/browser-console.module';
import { ClientAccessModule } from '../client-access/client-access.module';
import { ConsoleShareController, PublicConsoleController } from './console-share.controller';
import { ConsoleShareService } from './console-share.service';

/** Time-limited console links for customers (the server's screen in their browser, no account, no BMC password). */
@Module({
  imports: [AssetsModule, KvmModule, BrowserConsoleModule, ClientAccessModule],
  controllers: [ConsoleShareController, PublicConsoleController],
  providers: [ConsoleShareService],
  exports: [ConsoleShareService],
})
export class ConsoleShareModule {}
