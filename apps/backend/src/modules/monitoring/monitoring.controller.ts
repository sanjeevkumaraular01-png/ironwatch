import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { OrgRole } from '@prisma/client';
import { MonitoringService, MetricType } from './monitoring.service';
import { MonitoringScheduler } from './monitoring.scheduler';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

class MetricQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() type?: MetricType;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
}

@ApiTags('Monitoring')
@ApiBearerAuth('JWT-auth')
@Controller('monitoring')
export class MonitoringController {
  constructor(
    private readonly monitoringService: MonitoringService,
    private readonly scheduler: MonitoringScheduler,
  ) {}

  @Post('collect')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Queue metric collection for every managed asset in the organization now' })
  collectAll(@OrganizationId() orgId: string) {
    return this.scheduler.collectAll(orgId);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get dashboard overview metrics for the organization' })
  getDashboardMetrics(@OrganizationId() orgId: string) {
    return this.monitoringService.getDashboardMetrics(orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get('assets/:assetId/metrics')
  @ApiOperation({ summary: 'Get historical metrics for an asset' })
  getMetrics(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @Query() query: MetricQueryDto,
  ) {
    const fromDate = query.from ? new Date(query.from) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const toDate = query.to ? new Date(query.to) : new Date();
    return this.monitoringService.getMetrics(assetId, orgId, query.type, fromDate, toDate, query);
  }

  @RequireAssetAction('view', 'assetId')
  @Get('assets/:assetId/latest')
  @ApiOperation({ summary: 'Get latest metrics snapshot for an asset' })
  getLatestMetrics(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.monitoringService.getLatestMetrics(assetId, orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Post('assets/:assetId/collect')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Trigger immediate metrics collection for an asset' })
  collectMetrics(@Param('assetId') assetId: string) {
    return this.monitoringService.collectMetrics(assetId);
  }
}
