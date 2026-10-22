import { Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { ClientAccessService } from './client-access.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('Assets')
@ApiBearerAuth('JWT-auth')
@Controller('assets')
export class ClientAccessController {
  constructor(private readonly access: ClientAccessService) {}

  @RequireAssetAction('manage', 'id')
  @Get(':id/client-access')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Recent temporary BMC logins created for customers on this server' })
  list(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.access.list(id, orgId);
  }

  @AuditBmc({ action: 'BMC_CLIENT_LOGIN_CREATE', assetParam: 'id' })
  @RequireAssetAction('manage', 'id')
  @Post(':id/client-access')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Create a 5-minute user inside the BMC for a customer (password returned once)' })
  create(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.access.create(id, orgId, userId);
  }

  @AuditBmc({ action: 'BMC_CLIENT_LOGIN_REVOKE', assetParam: 'id' })
  @RequireAssetAction('manage', 'id')
  @Delete(':id/client-access/:accessId')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Remove a customer BMC login now' })
  revoke(@Param('id') id: string, @Param('accessId') accessId: string, @OrganizationId() orgId: string) {
    return this.access.revoke(id, accessId, orgId);
  }
}
