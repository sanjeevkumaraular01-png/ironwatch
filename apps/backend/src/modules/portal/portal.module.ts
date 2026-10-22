import { Module } from '@nestjs/common';
import { IpmiModule } from '../ipmi/ipmi.module';
import { ConsoleShareModule } from '../console-share/console-share.module';
import { PortalController } from './portal.controller';

/** Customer portal API (role CUSTOMER): own servers only, power, console, hardware summary. */
@Module({
  imports: [IpmiModule, ConsoleShareModule],
  controllers: [PortalController],
})
export class PortalModule {}
