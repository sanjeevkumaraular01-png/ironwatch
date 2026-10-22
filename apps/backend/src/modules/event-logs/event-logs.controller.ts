import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { EventLogsService, EventLogFilters, EventSeverity, EventSource } from './event-logs.service';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

class EventLogQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() severity?: EventSeverity;
  @ApiPropertyOptional() @IsOptional() @IsString() source?: EventSource;
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
}

@ApiTags('Event Logs')
@ApiBearerAuth('JWT-auth')
@Controller('event-logs')
export class EventLogsController {
  constructor(private readonly eventLogsService: EventLogsService) {}

  @Get()
  @ApiOperation({ summary: 'Get all event logs for the organization' })
  getOrgLogs(
    @OrganizationId() orgId: string,
    @Query() query: EventLogQueryDto,
  ) {
    const filters: EventLogFilters = {
      severity: query.severity,
      source: query.source,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      search: query.search,
    };
    return this.eventLogsService.getOrgLogs(orgId, query, filters);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Get event log statistics for the organization' })
  getStats(@OrganizationId() orgId: string) {
    return this.eventLogsService.getLogStats(orgId);
  }

  @RequireAssetAction('view', 'assetId')
  @Get('assets/:assetId')
  @ApiOperation({ summary: 'Get event logs for a specific asset' })
  getLogs(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @Query() query: EventLogQueryDto,
  ) {
    const filters: EventLogFilters = {
      severity: query.severity,
      source: query.source,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      search: query.search,
    };
    return this.eventLogsService.getLogs(assetId, orgId, query, filters);
  }
}
