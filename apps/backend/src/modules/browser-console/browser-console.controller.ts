import { Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';
import { BrowserConsoleService } from './browser-console.service';

/** Console: one button that shows a server's screen (VNC where the BMC has it, otherwise its HTML5 console). */
@ApiTags('Console')
@ApiBearerAuth('JWT-auth')
@Controller('console')
export class BrowserConsoleController {
  constructor(private readonly consoles: BrowserConsoleService) {}

  @Get('status')
  @ApiOperation({ summary: 'Console browsers: how many, how many free' })
  status() {
    return this.consoles.status();
  }

  @AuditBmc({ action: 'CONSOLE_OPEN', assetParam: 'assetId' })
  @RequireAssetAction('kvm', 'assetId')
  @Post('assets/:assetId/session')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: "Open the server's console and return the viewer connection" })
  open(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.consoles.openConsole(assetId, orgId, userId);
  }

  @Get('sessions/:id/progress')
  @ApiOperation({ summary: 'Signing in → opening the viewer → ready (or what to do by hand)' })
  progress(@Param('id') id: string) {
    return this.consoles.progress(id);
  }

  @AuditBmc({ action: 'CONSOLE_CLOSE', resource: 'console-session', idParam: 'id' })
  @Delete('sessions/:id')
  @Roles(OrgRole.MEMBER)
  end(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.consoles.end(id, userId);
  }
}
