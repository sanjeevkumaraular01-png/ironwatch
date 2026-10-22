import { Module } from '@nestjs/common';
import { SensorsController } from './sensors.controller';
import { SensorsService } from './sensors.service';

/** Fleet-wide sensor readings. */
@Module({
  controllers: [SensorsController],
  providers: [SensorsService],
})
export class SensorsModule {}
