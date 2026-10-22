import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CustomersService, CUSTOMER_ACTIONS, SCOPE_TYPES } from './customers.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ASSET_ACTIONS } from '../../common/access/access-rules';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class CustomerDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @ApiPropertyOptional({ description: 'Id in the billing system (e.g. WHMCS client id)' }) @IsOptional() @IsString() @MaxLength(80) externalRef?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsArray() @IsIn(CUSTOMER_ACTIONS as unknown as string[], { each: true }) permissions?: string[];
}

class UpdateCustomerDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(80) externalRef?: string;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsArray() @IsIn(CUSTOMER_ACTIONS as unknown as string[], { each: true }) permissions?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class AssignDto {
  @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) assetIds: string[];
  @IsBoolean() assign: boolean;
}

class PortalUserDto {
  @IsEmail() email: string;
  @IsOptional() @IsString() @Matches(/^[a-zA-Z0-9_.-]{3,50}$/, { message: 'Username: 3-50 letters, numbers, _ . -' }) username?: string;
  @IsOptional() @IsString() @MaxLength(80) firstName?: string;
  @IsOptional() @IsString() @MaxLength(80) lastName?: string;
}

class PolicyDto {
  @IsOptional() @IsString() @IsNotEmpty() userId?: string;
  @IsOptional() @IsString() @IsNotEmpty() groupId?: string;
  @IsIn(SCOPE_TYPES as unknown as string[]) scopeType: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(120, { each: true }) scopeValues?: string[];
  @IsArray() @IsIn(ASSET_ACTIONS as unknown as string[], { each: true }) actions: string[];
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

@ApiTags('Customers')
@ApiBearerAuth('JWT-auth')
class SuspensionDto {
  @IsBoolean() suspended: boolean;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

@Controller('customers')
@Roles(OrgRole.ADMIN)
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiOperation({ summary: 'Customers of this organization with their server and portal user counts' })
  list(@OrganizationId() orgId: string) {
    return this.customers.list(orgId);
  }

  @Get(':id')
  get(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.customers.get(id, orgId);
  }

  @Post()
  create(@Body() dto: CustomerDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.create(orgId, dto, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCustomerDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.update(id, orgId, dto, user);
  }

  @Delete(':id')
  @Roles(OrgRole.OWNER)
  remove(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.remove(id, orgId, user);
  }

  @Post(':id/servers')
  @ApiOperation({ summary: 'Give servers to the customer (assign: true) or take them away' })
  assign(@Param('id') id: string, @Body() dto: AssignDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.assign(id, orgId, dto.assetIds, dto.assign, user);
  }

  @Post('servers/:assetId/suspension')
  @ApiOperation({ summary: 'Suspend a server for its customer (look only) or lift the suspension' })
  suspension(@Param('assetId') assetId: string, @Body() dto: SuspensionDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.setSuspension(assetId, orgId, dto.suspended, dto.reason, user);
  }

  @Post(':id/users')
  @ApiOperation({ summary: 'Create a customer portal login (password returned once)' })
  addUser(@Param('id') id: string, @Body() dto: PortalUserDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.addPortalUser(id, orgId, dto, user);
  }

  @Delete(':id/users/:userId')
  removeUser(@Param('id') id: string, @Param('userId') userId: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.removePortalUser(id, orgId, userId, user);
  }
}

@ApiTags('Customers')
@ApiBearerAuth('JWT-auth')
@Controller('access-policies')
@Roles(OrgRole.ADMIN)
export class AccessPoliciesController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiOperation({ summary: 'Access limits of staff (Members, Viewers)' })
  list(@OrganizationId() orgId: string, @Query('userId') userId?: string, @Query('groupId') groupId?: string) {
    return this.customers.policies(orgId, userId, groupId);
  }

  @Post()
  @ApiOperation({ summary: 'Limit a Member or Viewer to some servers and actions' })
  add(@Body() dto: PolicyDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.addPolicy(orgId, dto, user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.removePolicy(orgId, id, user);
  }
}

class GroupDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}
class NewGroupDto extends GroupDto {
  @IsString() @IsNotEmpty() @MaxLength(60) declare name: string;
}
class MemberDto {
  @IsString() @IsNotEmpty() userId: string;
}

/** Teams of staff whose access limits apply to every Member / Viewer in them. */
@ApiTags('Customers')
@ApiBearerAuth('JWT-auth')
@Controller('staff-groups')
@Roles(OrgRole.ADMIN)
export class StaffGroupsController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@OrganizationId() orgId: string) {
    return this.customers.groups(orgId);
  }

  @Post()
  create(@OrganizationId() orgId: string, @Body() dto: NewGroupDto, @CurrentUser() user: JwtPayload) {
    return this.customers.createGroup(orgId, dto, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: GroupDto, @CurrentUser() user: JwtPayload) {
    return this.customers.updateGroup(id, orgId, dto, user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.removeGroup(id, orgId, user);
  }

  @Post(':id/members')
  addMember(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: MemberDto, @CurrentUser() user: JwtPayload) {
    return this.customers.addGroupMember(id, orgId, dto.userId, user);
  }

  @Delete(':id/members/:userId')
  removeMember(@Param('id') id: string, @Param('userId') userId: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.customers.removeGroupMember(id, orgId, userId, user);
  }
}
