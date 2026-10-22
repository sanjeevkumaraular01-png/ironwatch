import { BadRequestException, Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IpmiService } from './ipmi.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('IPMI')
@ApiBearerAuth('JWT-auth')
@Controller('ipmi')
export class IpmiController {
  constructor(private readonly ipmiService: IpmiService) {}

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/status')
  @ApiOperation({ summary: 'Get combined IPMI status (power + sensors)' })
  getStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getStatus(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER', assetParam: 'assetId', bodyFields: ['action'] })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Execute a power action (power_on / power_off / power_cycle / reset)' })
  powerAction(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @Body('action') action: string,
  ) {
    if (!action) throw new BadRequestException('action is required');
    return this.ipmiService.powerAction(assetId, orgId, action);
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/power')
  @ApiOperation({ summary: 'Get power status of asset via IPMI' })
  getPowerStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getPowerStatus(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER_ON', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/on')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power on asset via IPMI' })
  powerOn(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerOn(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER_OFF', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/off')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power off asset via IPMI' })
  powerOff(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerOff(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER_CYCLE', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/cycle')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power cycle asset via IPMI' })
  powerCycle(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerCycle(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER_RESET', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/reset')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power reset asset via IPMI' })
  powerReset(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerReset(assetId, orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/sensors')
  @ApiOperation({ summary: 'Get sensor readings from asset via IPMI' })
  getSensors(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getSensors(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_SEL_READ', assetParam: 'assetId' })
  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/sel')
  @ApiOperation({ summary: 'Get system event log (SEL) from asset via IPMI' })
  getSelLog(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getSelLog(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_SEL_CLEAR', assetParam: 'assetId' })
  @RequireAssetAction('manage', 'assetId')
  @Delete(':assetId/sel')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Clear the system event log (SEL) on asset via IPMI' })
  clearSel(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.clearSel(assetId, orgId);
  }
}
