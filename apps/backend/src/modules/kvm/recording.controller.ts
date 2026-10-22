import { Controller, Delete, Get, Param, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import type { Response } from 'express';
import { RecordingService } from './recording.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('KVM')
@ApiBearerAuth('JWT-auth')
@Controller()
export class RecordingController {
  constructor(private readonly recordings: RecordingService) {}

  @RequireAssetAction('manage', 'id')
  @Get('assets/:id/recordings')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Screen recordings of this server’s KVM sessions (kept 30 days)' })
  list(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.recordings.list(id, orgId);
  }

  @AuditBmc({ action: 'KVM_RECORDING_VIEW', resource: 'kvm-recording', idParam: 'id' })
  @Get('recordings/:id/file')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'The recording file (gzip of timestamped RFB frames) for the player' })
  async file(@Param('id') id: string, @OrganizationId() orgId: string, @Res() res: Response) {
    const { stream, name } = await this.recordings.file(id, orgId);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    stream.pipe(res);
  }

  @AuditBmc({ action: 'KVM_RECORDING_DELETE', resource: 'kvm-recording', idParam: 'id' })
  @Delete('recordings/:id')
  @Roles(OrgRole.ADMIN)
  remove(@Param('id') id: string, @OrganizationId() orgId: string) {
    return this.recordings.remove(id, orgId);
  }
}
