import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ServicesService, SERVICE_STATUSES, SERVICE_TYPES } from './services.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UnrestrictedGuard } from '../../common/access/unrestricted.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class ServiceDto {
  @IsOptional() @IsIn(SERVICE_TYPES as unknown as string[]) type?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string | null;
  @IsOptional() @IsString() @MaxLength(64) externalRef?: string | null;
  @IsOptional() @IsString() @MaxLength(60) coloLocation?: string | null;
  @IsOptional() @IsString() @MaxLength(40) coloRack?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) coloUnits?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(1000) coloPowerKw?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) price?: number | null;
  @IsOptional() @IsString() @MaxLength(3) currency?: string | null;
  @IsOptional() @IsIn(['monthly', 'quarterly', 'half-yearly', 'yearly', 'one-time', null]) billingCycle?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}
class NewServiceDto extends ServiceDto {
  @IsString() @IsNotEmpty() @MaxLength(40) customerId: string;
  @IsOptional() @IsIn(['PENDING', 'ACTIVE']) status?: 'PENDING' | 'ACTIVE';
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) assetIds?: string[];
}
class ServersDto {
  @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) assetIds: string[];
}
class ReasonDto {
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}
class ListQuery {
  @IsOptional() @IsIn(SERVICE_STATUSES as unknown as string[]) status?: string;
  @IsOptional() @IsString() @MaxLength(40) customerId?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

const who = (u: JwtPayload) => ({ sub: u.sub, label: u.username ?? u.email });

/** Orders / services (staff with access to all servers; changes by admins). */
@ApiTags('Services')
@ApiBearerAuth('JWT-auth')
@UseGuards(UnrestrictedGuard)
@Controller('services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @ApiOperation({ summary: 'Services with customer, servers and status' })
  list(@OrganizationId() orgId: string, @Query() q: ListQuery) {
    return this.services.list(orgId, q);
  }

  @Post()
  @Roles(OrgRole.ADMIN)
  create(@OrganizationId() orgId: string, @Body() dto: NewServiceDto, @CurrentUser() user: JwtPayload) {
    return this.services.create(orgId, dto, who(user));
  }

  @Get(':id')
  get(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.services.get(id, orgId);
  }

  @Patch(':id')
  @Roles(OrgRole.ADMIN)
  update(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ServiceDto, @CurrentUser() user: JwtPayload) {
    return this.services.update(id, orgId, dto, who(user));
  }

  @Post(':id/servers')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Set the servers of the service' })
  servers(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ServersDto, @CurrentUser() user: JwtPayload) {
    return this.services.setServers(id, orgId, dto.assetIds, who(user));
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  suspend(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ReasonDto, @CurrentUser() user: JwtPayload) {
    return this.services.suspend(id, orgId, dto.reason, who(user));
  }

  @Post(':id/unsuspend')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Lift a suspension, or activate a pending service' })
  unsuspend(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.services.unsuspend(id, orgId, who(user));
  }

  @Post(':id/terminate')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  terminate(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ReasonDto, @CurrentUser() user: JwtPayload) {
    return this.services.terminate(id, orgId, dto.reason, who(user));
  }
}
