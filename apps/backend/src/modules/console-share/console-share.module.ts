import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { KvmModule } from '../kvm/kvm.module';
import { ConsoleShareController, PublicConsoleController } from './console-share.controller';
import { ConsoleShareService } from './console-share.service';

/** Time-limited console links for customers (KVM in the browser, no account, no BMC password). */
@Module({
  imports: [AssetsModule, KvmModule],
  controllers: [ConsoleShareController, PublicConsoleController],
  providers: [ConsoleShareService],
  exports: [ConsoleShareService],
})
export class ConsoleShareModule {}
