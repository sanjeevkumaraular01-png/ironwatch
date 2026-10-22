import { Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JobsService } from './jobs.service';
import { SystemLogService } from './system-log.service';
import { ChecklistService } from './checklist.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class ErrorQuery {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @MaxLength(120) context?: string;
}

/** Tools: background jobs, error log and the security checklist. */
@ApiTags('System')
@ApiBearerAuth('JWT-auth')
@Roles(OrgRole.ADMIN)
@Controller('system')
export class SystemController {
  constructor(
    private readonly jobs: JobsService,
    private readonly logs: SystemLogService,
    private readonly checklist: ChecklistService,
  ) {}

  @Get('jobs')
  @ApiOperation({ summary: 'Scheduled jobs and work queues' })
  jobsOverview() {
    return this.jobs.overview();
  }

  @Post('jobs/:queue/:id/retry')
  @HttpCode(HttpStatus.OK)
  retry(@Param('queue') queue: string, @Param('id') id: string) {
    return this.jobs.retry(queue, id);
  }

  @Delete('jobs/:queue/failed')
  clearFailed(@Param('queue') queue: string) {
    return this.jobs.clearFailed(queue);
  }

  /** Errors are server-wide (they can name any organization's servers), so super administrators only. */
  @Get('errors')
  errors(@CurrentUser() user: JwtPayload, @Query() q: ErrorQuery) {
    if (!user.isSuperAdmin) throw new ForbiddenException('Only a super administrator can read the error log');
    return this.logs.list(q);
  }

  @Delete('errors')
  clearErrors(@CurrentUser() user: JwtPayload) {
    if (!user.isSuperAdmin) throw new ForbiddenException('Only a super administrator can clear the error log');
    return this.logs.clear();
  }

  @Get('checklist')
  @ApiOperation({ summary: 'Security checklist: serious threats first' })
  run(@OrganizationId() orgId: string) {
    return this.checklist.run(orgId);
  }
}
