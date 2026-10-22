import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ConsoleShareModule } from '../console-share/console-share.module';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';
import { BusinessReportsService } from './business-reports';
import { BusinessReportsController } from './business-reports.controller';
import { LocationsModule } from '../locations/locations.module';

/** Orders / services. */
@Module({
  imports: [AuditModule, ConsoleShareModule, LocationsModule],
  controllers: [ServicesController, BusinessReportsController],
  providers: [ServicesService, BusinessReportsService],
  exports: [ServicesService],
})
export class ServicesModule {}
