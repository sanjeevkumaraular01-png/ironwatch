import { BadRequestException, Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IpmiService } from './ipmi.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('IPMI')
@ApiBearerAuth('JWT-auth')
@Controller('ipmi')
export class IpmiController {
  constructor(private readonly ipmiService: IpmiService) {}

  @Get(':assetId/status')
  @ApiOperation({ summary: 'Get combined IPMI status (power + sensors)' })
  getStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getStatus(assetId, orgId);
  }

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

  @Get(':assetId/power')
  @ApiOperation({ summary: 'Get power status of asset via IPMI' })
  getPowerStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getPowerStatus(assetId, orgId);
  }

  @Post(':assetId/power/on')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power on asset via IPMI' })
  powerOn(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerOn(assetId, orgId);
  }

  @Post(':assetId/power/off')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power off asset via IPMI' })
  powerOff(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerOff(assetId, orgId);
  }

  @Post(':assetId/power/cycle')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power cycle asset via IPMI' })
  powerCycle(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerCycle(assetId, orgId);
  }

  @Post(':assetId/power/reset')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power reset asset via IPMI' })
  powerReset(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.powerReset(assetId, orgId);
  }

  @Get(':assetId/sensors')
  @ApiOperation({ summary: 'Get sensor readings from asset via IPMI' })
  getSensors(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getSensors(assetId, orgId);
  }

  @Get(':assetId/sel')
  @ApiOperation({ summary: 'Get system event log (SEL) from asset via IPMI' })
  getSelLog(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.getSelLog(assetId, orgId);
  }

  @Delete(':assetId/sel')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Clear the system event log (SEL) on asset via IPMI' })
  clearSel(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipmiService.clearSel(assetId, orgId);
  }
}
