import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { IpamController } from './ipam.controller';
import { IpamService } from './ipam.service';

/** IP address management. */
@Module({
  imports: [AuditModule],
  controllers: [IpamController],
  providers: [IpamService],
  exports: [IpamService],
})
export class IpamModule {}
