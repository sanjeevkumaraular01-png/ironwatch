import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { RedfishService, RedfishPowerAction } from './redfish.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('Redfish')
@ApiBearerAuth('JWT-auth')
@Controller('redfish')
export class RedfishController {
  constructor(private readonly redfishService: RedfishService) {}

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/system')
  @ApiOperation({ summary: 'Get Redfish system information' })
  getSystem(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.redfishService.getSystem(assetId, orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/chassis')
  @ApiOperation({ summary: 'Get Redfish chassis information' })
  getChassis(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.redfishService.getChassis(assetId, orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/manager')
  @ApiOperation({ summary: 'Get Redfish manager (BMC) information' })
  getManager(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.redfishService.getManager(assetId, orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/sensors')
  @ApiOperation({ summary: 'Get sensor readings via Redfish' })
  getSensors(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.redfishService.getSensors(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_SEL_READ', assetParam: 'assetId' })
  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/event-logs')
  @ApiOperation({ summary: 'Get event logs via Redfish' })
  getEventLogs(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.redfishService.getEventLogs(assetId, orgId);
  }

  @AuditBmc({ action: 'BMC_POWER', assetParam: 'assetId', bodyFields: ['action', 'resetType'] })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Perform power action via Redfish' })
  powerAction(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @Body('action') action: RedfishPowerAction,
  ) {
    return this.redfishService.powerAction(assetId, orgId, action);
  }
}
