import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ProxmoxService } from './proxmox.service';
import { ProxmoxController } from './proxmox.controller';
import { AssetsModule } from '../assets/assets.module';

@Module({
  imports: [
    HttpModule.register({ timeout: 20000 }),
    AssetsModule,
  ],
  controllers: [ProxmoxController],
  providers: [ProxmoxService],
  exports: [ProxmoxService],
})
export class ProxmoxModule {}
