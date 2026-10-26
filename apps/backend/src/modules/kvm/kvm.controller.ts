import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { KvmService, type KvmSession } from './kvm.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

/** Never send the stored VNC password of a shared console back to a browser. */
const withoutSecrets = ({ vncPassword: _vnc, ...rest }: KvmSession) => rest;

@ApiTags('KVM')
@ApiBearerAuth('JWT-auth')
@Controller('kvm')
export class KvmController {
  constructor(private readonly kvmService: KvmService) {}

  @Get('sessions')
  @ApiOperation({ summary: 'Get active KVM sessions for the organization' })
  getSessions(@OrganizationId() orgId: string) {
    return this.kvmService.getSessions(orgId).then((list) => list.map(withoutSecrets));
  }

  @AuditBmc({ action: 'KVM_SESSION_OPEN', assetParam: 'assetId', bodyFields: ['port'] })
  @RequireAssetAction('kvm', 'assetId')
  @Post('assets/:assetId/session')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Create a new KVM session for an asset' })
  async createSession(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @CurrentUser() user: JwtPayload,
    @Body() body: { port?: number } = {},
  ) {
    const session = await this.kvmService.createSession(assetId, orgId, user.sub, { port: body?.port ? Number(body.port) : undefined });
    return { ...withoutSecrets(session), wsPath: `/kvm/ws?sessionId=${session.id}&token=${session.token}` };
  }

  @RequireAssetAction('kvm', 'assetId')
  @Get('assets/:assetId/vnc')
  @ApiOperation({ summary: 'Does this BMC offer VNC, or only its own web console?' })
  vncCheck(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.kvmService.vncCheck(assetId, orgId);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({ summary: 'Get KVM session details' })
  getSession(@Param('sessionId') sessionId: string) {
    return withoutSecrets(this.kvmService.getSession(sessionId));
  }

  @AuditBmc({ action: 'KVM_SESSION_CLOSE', resource: 'kvm-session', idParam: 'sessionId' })
  @Delete('sessions/:sessionId')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Terminate a KVM session' })
  terminateSession(@Param('sessionId') sessionId: string) {
    return this.kvmService.terminateSession(sessionId);
  }
}
