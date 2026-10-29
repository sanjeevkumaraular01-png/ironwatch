import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { SwitchesService } from './switches.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

class TrafficQuery {
  @IsString() port: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(960) hours?: number;
}
class MonthQuery {
  @Matches(/^\d{4}-\d{2}$/) month: string;
}

/** Network switches: ports, neighbours, traffic and health (Arista eAPI). */
@ApiTags('Switches')
@ApiBearerAuth('JWT-auth')
@Controller('switches')
export class SwitchesController {
  constructor(private readonly switches: SwitchesService) {}

  @Get('map')
  @ApiOperation({ summary: 'Network map: switches, which server is on which port, and unknown neighbours' })
  map(@OrganizationId() orgId: string) {
    return this.switches.map(orgId);
  }

  @Get(':assetId')
  @RequireAssetAction('hardware', 'assetId')
  @ApiOperation({ summary: 'Latest ports, neighbours and environment of a switch' })
  state(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.switches.state(assetId, orgId);
  }

  @Post(':assetId/refresh')
  @HttpCode(HttpStatus.OK)
  @RequireAssetAction('manage', 'assetId')
  @ApiOperation({ summary: 'Read the switch now' })
  async refresh(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    await this.switches.state(assetId, orgId);
    return this.switches.collect(assetId);
  }

  @Get(':assetId/traffic')
  @RequireAssetAction('hardware', 'assetId')
  traffic(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @Query() q: TrafficQuery) {
    return this.switches.traffic(assetId, orgId, q.port, q.hours ?? 24);
  }

  @Get(':assetId/usage')
  @RequireAssetAction('hardware', 'assetId')
  @ApiOperation({ summary: 'TB in/out per port for a month' })
  usage(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @Query() q: MonthQuery) {
    return this.switches.usage(assetId, orgId, q.month);
  }

  @Get('servers/:assetId/connections')
  @RequireAssetAction('view', 'assetId')
  @ApiOperation({ summary: 'Switch ports this server is plugged into' })
  connections(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.switches.connections(assetId, orgId);
  }
}
