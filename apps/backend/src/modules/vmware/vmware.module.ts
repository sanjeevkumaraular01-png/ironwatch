import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { VmwareService } from './vmware.service';
import { VmwareController } from './vmware.controller';
import { AssetsModule } from '../assets/assets.module';

@Module({
  imports: [
    HttpModule.register({ timeout: 20000 }),
    AssetsModule,
  ],
  controllers: [VmwareController],
  providers: [VmwareService],
  exports: [VmwareService],
})
export class VmwareModule {}
