import { Module } from '@nestjs/common';
import { KvmService } from './kvm.service';
import { KvmController } from './kvm.controller';
import { KvmWsProxy } from './kvm-ws.proxy';
import { AssetsModule } from '../assets/assets.module';

@Module({
  imports: [AssetsModule],
  controllers: [KvmController],
  providers: [KvmService, KvmWsProxy],
  exports: [KvmService],
})
export class KvmModule {}
