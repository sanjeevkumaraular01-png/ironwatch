import { BadRequestException, Body, Controller, Delete, Get, Logger, Optional, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IpmiService } from './ipmi.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EventsGateway } from '../events/events.gateway';
import { BmcReadCache } from './bmc-read-cache';
import { PrismaService } from '../../prisma/prisma.service';

/** A power command answers within this time; a slower BMC finishes in the background and the result is pushed live. */
const POWER_WAIT_MS = 6_000;

@ApiTags('IPMI')
@ApiBearerAuth('JWT-auth')
@Controller('ipmi')
export class IpmiController {
  private readonly logger = new Logger(IpmiController.name);

  constructor(
    private readonly ipmiService: IpmiService,
    private readonly cache: BmcReadCache,
    private readonly events: EventsGateway,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  /** The BMC's final answer to a power command, kept on the server's Events (never lost when nobody is watching). */
  private record(assetId: string, action: string, ok: boolean, message: string) {
    const what = action.replace(/^power_/, 'power ').replace(/_/g, ' ');
    this.logger.log(`Power command ${what} on ${assetId}: ${ok ? 'confirmed' : 'failed'}${message ? ` (${message.slice(0, 160)})` : ''}`);
    void this.prisma?.eventLog
      .create({ data: { assetId, source: 'SYSTEM', severity: ok ? 'INFO' : 'WARNING', message: ok ? `Power command "${what}" confirmed by the BMC` : `Power command "${what}" failed: ${message.slice(0, 300)}` } })
      .catch(() => undefined);
  }

  /**
   * Runs a power command; if the BMC is slow, answers "sent" and tells the person the outcome over the live
   * connection when it arrives. Errors within the wait time are returned as usual.
   */
  private async power(assetId: string, orgId: string, userId: string, action: string, run: () => Promise<{ success: boolean; message: string }>) {
    this.cache.forget(orgId, assetId);
    const job = run()
      .then((r) => {
        this.record(assetId, action, r.success, r.message ?? '');
        return r;
      })
      .catch((err: unknown) => {
        this.record(assetId, action, false, err instanceof Error ? err.message : String(err));
        throw err;
      })
      .finally(() => this.cache.forget(orgId, assetId));
    const quick = await Promise.race([job.then((r) => ({ done: true as const, r })), new Promise<{ done: false }>((r) => setTimeout(() => r({ done: false }), POWER_WAIT_MS))]);
    if (quick.done) return quick.r;
    job
      .then((r) => this.events.emitToUser(userId, 'bmc:power', { assetId, action, success: r.success, message: r.message }))
      .catch((err: unknown) => this.events.emitToUser(userId, 'bmc:power', { assetId, action, success: false, message: err instanceof Error ? err.message : String(err) }));
    return { success: true, pending: true, message: 'Sent to the BMC. It is slow to confirm; you will see the result here when it answers.' };
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/status')
  @ApiOperation({ summary: 'Get combined IPMI status (power + sensors)' })
  getStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @Query('fresh') fresh?: string) {
    return this.cache.read(orgId, assetId, 'status', () => this.ipmiService.getStatus(assetId, orgId), { fresh: !!fresh });
  }

  @AuditBmc({ action: 'BMC_POWER', assetParam: 'assetId', bodyFields: ['action'] })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Execute a power action (power_on / power_off / power_cycle / reset)' })
  powerAction(
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
    @Body('action') action: string,
    @CurrentUser('sub') userId: string,
  ) {
    if (!action) throw new BadRequestException('action is required');
    return this.power(assetId, orgId, userId, action, () => this.ipmiService.powerAction(assetId, orgId, action));
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/power')
  @ApiOperation({ summary: 'Get power status of asset via IPMI' })
  getPowerStatus(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.cache.read(orgId, assetId, 'power', () => this.ipmiService.getPowerStatus(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_POWER_ON', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/on')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power on asset via IPMI' })
  powerOn(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.power(assetId, orgId, userId, 'power_on', () => this.ipmiService.powerOn(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_POWER_OFF', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/off')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power off asset via IPMI' })
  powerOff(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.power(assetId, orgId, userId, 'power_off', () => this.ipmiService.powerOff(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_POWER_CYCLE', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/cycle')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power cycle asset via IPMI' })
  powerCycle(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.power(assetId, orgId, userId, 'power_cycle', () => this.ipmiService.powerCycle(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_POWER_RESET', assetParam: 'assetId' })
  @RequireAssetAction('power', 'assetId')
  @Post(':assetId/power/reset')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Power reset asset via IPMI' })
  powerReset(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.power(assetId, orgId, userId, 'reset', () => this.ipmiService.powerReset(assetId, orgId));
  }

  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/sensors')
  @ApiOperation({ summary: 'Get sensor readings from asset via IPMI' })
  getSensors(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.cache.read(orgId, assetId, 'sensors', () => this.ipmiService.getSensors(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_SEL_READ', assetParam: 'assetId' })
  @RequireAssetAction('view', 'assetId')
  @Get(':assetId/sel')
  @ApiOperation({ summary: 'Get system event log (SEL) from asset via IPMI' })
  getSelLog(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    return this.cache.read(orgId, assetId, 'sel', () => this.ipmiService.getSelLog(assetId, orgId));
  }

  @AuditBmc({ action: 'BMC_SEL_CLEAR', assetParam: 'assetId' })
  @RequireAssetAction('manage', 'assetId')
  @Delete(':assetId/sel')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Clear the system event log (SEL) on asset via IPMI' })
  clearSel(@Param('assetId') assetId: string, @OrganizationId() orgId: string) {
    this.cache.forget(orgId, assetId);
    return this.ipmiService.clearSel(assetId, orgId);
  }
}
