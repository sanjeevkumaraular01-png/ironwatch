import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleShareModule } from '../console-share/console-share.module';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';

/** Orders / services. */
@Module({
  imports: [AuditModule, ConsoleShareModule],
  controllers: [ServicesController],
  providers: [ServicesService],
  exports: [ServicesService],
})
export class ServicesModule {}
