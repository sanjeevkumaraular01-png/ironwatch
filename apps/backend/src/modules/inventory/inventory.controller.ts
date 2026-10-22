import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { InventoryService } from './inventory.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('Assets')
@ApiBearerAuth('JWT-auth')
@Controller('assets')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @RequireAssetAction('hardware', 'id')
  @Get(':id/inventory')
  @ApiOperation({ summary: 'Last hardware inventory read from the BMC (CPUs, memory DIMMs, drives, NICs, PSUs, firmware)' })
  get(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.inventory.get(id, orgId);
  }

  @RequireAssetAction('hardware', 'id')
  @Get(':id/inventory/history')
  @ApiOperation({ summary: 'Hardware changes over time: DIMMs, drives, PSUs, CPUs, NICs added, removed or replaced; firmware updates' })
  history(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.inventory.history(id, orgId);
  }

  @RequireAssetAction('hardware', 'id')
  @Get(':id/inventory/history/:revisionId')
  @ApiOperation({ summary: 'The whole hardware inventory as it was at one history entry' })
  revision(@Param('id') id: string, @Param('revisionId') revisionId: string, @OrganizationId() orgId: string) {
    return this.inventory.revision(id, revisionId, orgId);
  }

  @AuditBmc({ action: 'BMC_INVENTORY_REFRESH', assetParam: 'id' })
  @RequireAssetAction('hardware', 'id')
  @Post(':id/inventory/refresh')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Read the hardware inventory from the BMC now' })
  refresh(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.inventory.refresh(id, orgId);
  }
}
