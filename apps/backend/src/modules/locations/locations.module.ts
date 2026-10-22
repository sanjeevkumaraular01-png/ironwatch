import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { LocationsController } from './locations.controller';
import { LocationsService } from './locations.service';

/** Data centers and racks. */
@Module({
  imports: [AuditModule],
  controllers: [LocationsController],
  providers: [LocationsService],
  exports: [LocationsService],
})
export class LocationsModule {}
