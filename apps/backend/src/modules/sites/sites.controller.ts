import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { SitesService } from './sites.service';
import { CreateSiteDto, UpdateSiteDto } from './dto/site.dto';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Sites')
@ApiBearerAuth('JWT-auth')
@Controller('sites')
export class SitesController {
  constructor(private readonly sites: SitesService) {}

  @Get()
  @ApiOperation({ summary: 'List sites (data centers) with server and alert counts' })
  list(@OrganizationId() orgId: string) {
    return this.sites.list(orgId);
  }

  @Get('match')
  @ApiOperation({ summary: 'Which site an IP address belongs to, by management subnet' })
  async match(@OrganizationId() orgId: string, @Query('ip') ip?: string) {
    const site = await this.sites.matchByIp(orgId, ip);
    return { site: site ? { id: site.id, name: site.name, code: site.code } : null };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one site' })
  findOne(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.sites.findOne(orgId, id);
  }

  @Post()
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Add a site; unassigned servers inside its subnets join it' })
  create(@OrganizationId() orgId: string, @Body() dto: CreateSiteDto) {
    return this.sites.create(orgId, dto);
  }

  @Patch(':id')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Update a site' })
  update(@OrganizationId() orgId: string, @Param('id') id: string, @Body() dto: UpdateSiteDto) {
    return this.sites.update(orgId, id, dto);
  }

  @Delete(':id')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Delete a site (its servers become unassigned)' })
  remove(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.sites.remove(orgId, id);
  }
}
