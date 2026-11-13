import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { IpamService } from './ipam.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireAssetAction } from '../../common/access/asset-action.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class SubnetDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(4094) vlan?: number | null;
  @IsOptional() @IsString() @MaxLength(15) gateway?: string | null;
  @IsOptional() @IsIn(['public', 'private', 'management', 'ipmi', null]) purpose?: string | null;
  @IsOptional() @IsString() @MaxLength(60) location?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  /** Scan the block automatically (through the DC agent of its network) and add what answers to the inventory */
  @IsOptional() @IsBoolean() scanEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(168) scanEveryHours?: number;
  @IsOptional() @IsBoolean() autoImport?: boolean;
}
class NewSubnetDto extends SubnetDto {
  @IsString() @IsNotEmpty() @MaxLength(18) cidr: string;
}
class SplitDto {
  /** Prefix length of the children, e.g. 24 to cut a /16 into /24 blocks */
  @IsInt() @Min(9) @Max(30) prefix: number;
}
const DEVICE_TYPES = ['SERVER', 'BMC', 'IDRAC', 'ILO', 'OPENBMC', 'SWITCH', 'PDU', 'UPS', 'STORAGE', 'UNKNOWN'] as const;
class UnknownAddDto {
  @IsString() @IsNotEmpty() @MaxLength(15) address: string;
  @IsOptional() @IsString() @MaxLength(17) mac?: string;
  @IsIn([...DEVICE_TYPES]) type: (typeof DEVICE_TYPES)[number];
  @IsOptional() @IsString() @MaxLength(120) hostname?: string;
}
class UnknownRecordDto {
  @IsString() @IsNotEmpty() @MaxLength(15) address: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsIn(['ASSIGNED', 'RESERVED']) status?: 'ASSIGNED' | 'RESERVED';
  @IsOptional() @IsString() @MaxLength(40) customerId?: string;
}
class AllocateDto {
  @IsOptional() @IsString() @MaxLength(15) address?: string;
  @IsOptional() @IsString() @MaxLength(40) assetId?: string;
  @IsOptional() @IsString() @MaxLength(40) customerId?: string;
  @IsOptional() @IsIn(['ASSIGNED', 'RESERVED']) status?: 'ASSIGNED' | 'RESERVED';
  @IsOptional() @IsString() @MaxLength(200) description?: string;
}

/** IP address management. Viewing needs full server access; changes need an admin. */
@ApiTags('IPAM')
@ApiBearerAuth('JWT-auth')
@Controller('ipam')
export class IpamController {
  constructor(private readonly ipam: IpamService) {}

  @Get('subnets')
  @ApiOperation({ summary: 'Blocks with used, reserved and free counts' })
  list(@OrganizationId() orgId: string) {
    return this.ipam.list(orgId);
  }

  @Get('unknown')
  @ApiOperation({ summary: 'Devices that answer on the network with no server in IronWatch' })
  unknown(@OrganizationId() orgId: string) {
    return this.ipam.unknownDevices(orgId);
  }

  @Post('unknown/add')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Add an unknown device to Servers (as discovered) and record its address' })
  addUnknown(@OrganizationId() orgId: string, @Body() dto: UnknownAddDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.addUnknown(orgId, dto, user);
  }

  @Post('unknown/record')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Record the address of an unknown device as known, without adding a server' })
  recordUnknown(@OrganizationId() orgId: string, @Body() dto: UnknownRecordDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.recordUnknown(orgId, dto, user);
  }

  @Post('subnets')
  @Roles(OrgRole.ADMIN)
  create(@OrganizationId() orgId: string, @Body() dto: NewSubnetDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.create(orgId, dto, user);
  }

  @Get('subnets/:id')
  get(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.ipam.get(id, orgId);
  }

  @Patch('subnets/:id')
  @Roles(OrgRole.ADMIN)
  update(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: SubnetDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.update(id, orgId, dto, user);
  }

  @Delete('subnets/:id')
  @Roles(OrgRole.ADMIN)
  remove(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.ipam.remove(id, orgId, user);
  }

  @Post('subnets/:id/split')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Split a block into child blocks of the given prefix' })
  split(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: SplitDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.split(id, orgId, dto.prefix, user);
  }

  @Post('subnets/:id/allocations')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Give out an address (or the next free one)' })
  allocate(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: AllocateDto, @CurrentUser() user: JwtPayload) {
    return this.ipam.allocate(id, orgId, dto, user);
  }

  @Delete('subnets/:id/allocations/:allocationId')
  @Roles(OrgRole.ADMIN)
  release(@Param('id') id: string, @Param('allocationId') allocationId: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.ipam.release(id, allocationId, orgId, user);
  }

  @Post('subnets/:id/record-seen')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Record the addresses already set on servers in this block' })
  recordSeen(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.ipam.recordSeen(id, orgId, user);
  }

  @Get('assets/:assetId')
  @RequireAssetAction('view', 'assetId')
  forAsset(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.ipam.forAsset(assetId, orgId);
  }
}
