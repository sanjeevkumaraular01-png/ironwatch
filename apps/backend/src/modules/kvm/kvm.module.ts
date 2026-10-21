import { Module } from '@nestjs/common';
import { KvmService } from './kvm.service';
import { KvmController } from './kvm.controller';
import { KvmWsProxy } from './kvm-ws.proxy';
import { RecordingService } from './recording.service';
import { RecordingController } from './recording.controller';
import { AssetsModule } from '../assets/assets.module';

@Module({
  imports: [AssetsModule],
  controllers: [KvmController, RecordingController],
  providers: [KvmService, KvmWsProxy, RecordingService],
  exports: [KvmService],
})
export class KvmModule {}
