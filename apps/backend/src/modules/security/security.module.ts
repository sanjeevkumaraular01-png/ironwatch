import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SecurityController } from './security.controller';
import { SecurityService } from './security.service';
import { IpIntelService } from './ip-intel.service';

// Global: auth (login failures) and monitoring (BMC logs) both report into it
@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [SecurityController],
  providers: [SecurityService, IpIntelService],
  exports: [SecurityService, IpIntelService],
})
export class SecurityModule {}
