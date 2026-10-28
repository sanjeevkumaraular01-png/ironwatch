import { Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditBmc } from '../../common/interceptors/bmc-audit.interceptor';
import { RequireAssetAction } from '../../common/access/asset-action.guard';
import { BrowserConsoleService } from './browser-console.service';

/** Universal console: any vendor's BMC web console in an IronWatch browser, for staff. */
@ApiTags('Universal console')
@ApiBearerAuth('JWT-auth')
@Controller('browser-console')
export class BrowserConsoleController {
  constructor(private readonly consoles: BrowserConsoleService) {}

  @Get('status')
  status() {
    return this.consoles.status();
  }

  @AuditBmc({ action: 'BROWSER_CONSOLE_OPEN', assetParam: 'assetId' })
  @RequireAssetAction('kvm', 'assetId')
  @Post('assets/:assetId/session')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: "Open the server's BMC web page in a console browser and stream it" })
  open(@Param('assetId') assetId: string, @OrganizationId() orgId: string, @CurrentUser('sub') userId: string) {
    return this.consoles.open(assetId, orgId, userId);
  }

  @Delete('sessions/:id')
  end(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.consoles.end(id, userId);
  }
}
