import { Module } from '@nestjs/common';
import { RedfishModule } from '../redfish/redfish.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { VaultController } from './vault.controller';
import { VaultService } from './vault.service';

/** BMC password vault: weak/default password checks, rotation on the BMC, owner-only reveal. */
@Module({
  imports: [RedfishModule, AuditModule, NotificationsModule],
  controllers: [VaultController],
  providers: [VaultService],
})
export class VaultModule {}
