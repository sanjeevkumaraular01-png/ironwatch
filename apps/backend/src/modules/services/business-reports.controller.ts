import { Controller, Get, Param, ParseEnumPipe, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsIn, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { BusinessReportsService } from './business-reports';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UnrestrictedGuard } from '../../common/access/unrestricted.guard';

enum ReportType {
  clients = 'clients',
  orders = 'orders',
  general = 'general',
}
class FormatQuery {
  @IsOptional() @IsIn(['pdf', 'xlsx', 'csv']) format?: 'pdf' | 'xlsx' | 'csv';
}

/** Clients, Orders and General reports (admins; money figures). */
@ApiTags('Reports')
@ApiBearerAuth('JWT-auth')
@Roles(OrgRole.ADMIN)
@UseGuards(UnrestrictedGuard)
@Controller('reports')
export class BusinessReportsController {
  constructor(private readonly reports: BusinessReportsService) {}

  @Get(':type')
  @ApiOperation({ summary: 'Download the Clients, Orders or General report as PDF, Excel or CSV' })
  async download(@OrganizationId() orgId: string, @Param('type', new ParseEnumPipe(ReportType)) type: ReportType, @Query() q: FormatQuery, @Res() res: Response) {
    const file = await this.reports.export(orgId, type, q.format ?? 'pdf');
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
  }
}
