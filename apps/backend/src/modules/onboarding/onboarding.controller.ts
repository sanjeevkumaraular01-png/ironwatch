import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AssetType, OrgRole } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { INVENTORY_STATUSES, OnboardingService } from './onboarding.service';

class OnboardDto {
  @IsString() @Length(1, 255) name: string;
  @IsEnum(AssetType) type: AssetType;
  @IsOptional() @IsString() @MaxLength(120) datacenter?: string;
  @IsOptional() @IsString() @MaxLength(120) vendor?: string;
  @IsOptional() @IsString() @MaxLength(150) model?: string;
  @IsOptional() @IsString() @MaxLength(120) serialNumber?: string;
  @IsOptional() @IsIn(INVENTORY_STATUSES) inventoryStatus?: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() @MaxLength(60) rack?: string;
  @IsOptional() @IsString() @MaxLength(20) rackUnit?: string;
  @IsOptional() @IsInt() @Min(1) @Max(60) heightU?: number;
  @IsOptional() @IsString() @MaxLength(255) ipAddress?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(64) @IsString({ each: true }) additionalIps?: string[];
  @IsOptional() @IsString() @MaxLength(255) fqdn?: string;
  @IsOptional() @IsString() @MaxLength(40) macAddress?: string;
  @IsOptional() @IsString() @MaxLength(60) gateway?: string;
  @IsOptional() @IsString() @MaxLength(60) netmask?: string;
  @IsOptional() @IsString() @MaxLength(80) osType?: string;
  @IsOptional() @IsString() agentId?: string;
  @IsOptional() @IsString() switchId?: string;
  @IsOptional() @IsString() @MaxLength(60) switchPort?: string;
  @IsOptional() @IsString() @MaxLength(60) serverPort?: string;
  @IsOptional() @IsString() pduId?: string;
  @IsOptional() @IsString() @MaxLength(60) pduOutlet?: string;
  @IsOptional() @IsString() @MaxLength(255) bmcAddress?: string;
  @IsOptional() @IsIn(['REDFISH', 'IPMI']) bmcType?: 'REDFISH' | 'IPMI';
  @IsOptional() @IsString() @MaxLength(120) bmcUsername?: string;
  @IsOptional() @IsString() @MaxLength(256) bmcPassword?: string;
  @IsOptional() @IsInt() @Min(1) @Max(65535) bmcPort?: number;
}

class BmcTestDto {
  @IsString() @Length(1, 255) address: string;
  @IsOptional() @IsString() agentId?: string;
  @IsIn(['REDFISH', 'IPMI']) type: 'REDFISH' | 'IPMI';
  @IsString() @MaxLength(120) username: string;
  @IsString() @MaxLength(256) password: string;
  @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
}

class ConnectionDto {
  @IsIn(['SWITCH', 'PDU']) kind: 'SWITCH' | 'PDU';
  @IsString() targetId: string;
  @IsString() @Length(1, 60) port: string;
  @IsOptional() @IsString() @MaxLength(60) localPort?: string;
}

/** The "Add device" wizard and recorded cables (switch port, PDU outlet). */
@ApiTags('Onboarding')
@ApiBearerAuth('JWT-auth')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Post('devices')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Add a device with its location, network, switch port, PDU outlet and BMC login in one step' })
  onboard(@OrganizationId() orgId: string, @CurrentUser('sub') userId: string, @Body() dto: OnboardDto) {
    return this.onboarding.onboard(orgId, userId, dto);
  }

  @Post('bmc-test')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.MEMBER)
  // Each test is a login attempt on a BMC: few per minute
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({ summary: 'Try a BMC login before saving the device (nothing is stored)' })
  bmcTest(@OrganizationId() orgId: string, @Body() dto: BmcTestDto) {
    return this.onboarding.bmcTest(orgId, dto);
  }

  @Get('assets/:id/connections')
  connections(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.onboarding.connections(orgId, id);
  }

  @Post('assets/:id/connections')
  @Roles(OrgRole.MEMBER)
  addConnection(@OrganizationId() orgId: string, @Param('id') id: string, @Body() dto: ConnectionDto) {
    return this.onboarding.addConnection(orgId, id, dto);
  }

  @Delete('connections/:id')
  @Roles(OrgRole.MEMBER)
  removeConnection(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.onboarding.removeConnection(orgId, id);
  }
}
