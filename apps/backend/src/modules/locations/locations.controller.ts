import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { LocationsService } from './locations.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class LocationDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(20) code?: string | null;
  @IsOptional() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @IsString() @MaxLength(60) country?: string | null;
  @IsOptional() @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @IsString() @MaxLength(80) provider?: string | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) powerCapacityKw?: number | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
class NewLocationDto extends LocationDto {
  @IsString() @IsNotEmpty() @MaxLength(60) declare name: string;
}
class RackDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(40) name?: string;
  @IsOptional() @IsString() @MaxLength(60) room?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(60) heightU?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1000) powerCapacityKw?: number | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
class NewRackDto extends RackDto {
  @IsString() @IsNotEmpty() @MaxLength(40) declare name: string;
}

/** Data centers and racks: rack space, power and the rack view. */
@ApiTags('Locations')
@ApiBearerAuth('JWT-auth')
@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'Locations with devices, rack space and power' })
  list(@OrganizationId() orgId: string) {
    return this.locations.list(orgId);
  }

  @Get('names')
  names(@OrganizationId() orgId: string) {
    return this.locations.names(orgId);
  }

  @Post('import')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Create locations and racks from the names already on servers' })
  import(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.locations.importFromServers(orgId, user);
  }

  @Post()
  @Roles(OrgRole.ADMIN)
  create(@OrganizationId() orgId: string, @Body() dto: NewLocationDto, @CurrentUser() user: JwtPayload) {
    return this.locations.create(orgId, dto, user);
  }

  @Get(':id')
  get(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.locations.get(id, orgId);
  }

  @Patch(':id')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Change a location; a new name is applied to its servers too' })
  update(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: LocationDto, @CurrentUser() user: JwtPayload) {
    return this.locations.update(id, orgId, dto, user);
  }

  @Delete(':id')
  @Roles(OrgRole.ADMIN)
  remove(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.locations.remove(id, orgId, user);
  }

  @Post(':id/racks')
  @Roles(OrgRole.ADMIN)
  addRack(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: NewRackDto, @CurrentUser() user: JwtPayload) {
    return this.locations.addRack(id, orgId, dto, user);
  }

  @Get(':id/scene')
  @ApiOperation({ summary: 'Racks and servers of a location for the 3D view' })
  scene(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.locations.scene(id, orgId);
  }

  @Get(':id/racks/:rackId')
  @ApiOperation({ summary: 'The rack view: servers by U position' })
  elevation(@Param('id') id: string, @Param('rackId') rackId: string, @OrganizationId() orgId: string) {
    return this.locations.elevation(id, rackId, orgId);
  }

  @Patch(':id/racks/:rackId')
  @Roles(OrgRole.ADMIN)
  updateRack(@Param('id') id: string, @Param('rackId') rackId: string, @OrganizationId() orgId: string, @Body() dto: RackDto, @CurrentUser() user: JwtPayload) {
    return this.locations.updateRack(id, rackId, orgId, dto, user);
  }

  @Delete(':id/racks/:rackId')
  @Roles(OrgRole.ADMIN)
  removeRack(@Param('id') id: string, @Param('rackId') rackId: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.locations.removeRack(id, rackId, orgId, user);
  }
}
