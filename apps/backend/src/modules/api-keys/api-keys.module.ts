import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { IpmiModule } from '../ipmi/ipmi.module';
import { ConsoleShareModule } from '../console-share/console-share.module';
import { CustomersModule } from '../customers/customers.module';
import { SlaModule } from '../sla/sla.module';
import { ServicesModule } from '../services/services.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { ApiKeyGuard } from './api-key.guard';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

/** API keys and the integration API they unlock (WHMCS module, scripts). */
@Module({
  imports: [AuditModule, NotificationsModule, IpmiModule, ConsoleShareModule, CustomersModule, SlaModule, ServicesModule],
  controllers: [ApiKeysController, IntegrationsController],
  providers: [ApiKeysService, ApiKeyGuard, IntegrationsService],
})
export class ApiKeysModule {}
