import { Module } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';
import { InvitesController } from './invites.controller';
import { InvitesService } from './invites.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [NotificationsModule, AuditModule],
  controllers: [OrganizationsController, InvitesController],
  providers: [OrganizationsService, InvitesService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
