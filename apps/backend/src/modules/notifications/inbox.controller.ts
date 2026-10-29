import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, Max, Min } from 'class-validator';
import { InboxService } from './inbox.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class InboxQuery {
  @IsOptional() @IsISO8601() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() unread?: boolean;
  @IsOptional() @IsIn(['INFO', 'WARNING', 'CRITICAL']) severity?: string;
}

/** Notification center: notices IronWatch has sent, with read / unread per person. */
@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@Controller('inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  @ApiOperation({ summary: 'Newest notices first; `before` pages back' })
  list(@CurrentUser() user: JwtPayload, @OrganizationId() orgId: string, @Query() q: InboxQuery) {
    return this.inbox.list(user, orgId, q);
  }

  @Get('unread')
  @ApiOperation({ summary: 'Number of unread notices' })
  async unread(@CurrentUser() user: JwtPayload, @OrganizationId() orgId: string) {
    return { unread: await this.inbox.unreadCount(user, orgId) };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  readAll(@CurrentUser() user: JwtPayload) {
    return this.inbox.markAllRead(user);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  read(@CurrentUser() user: JwtPayload, @OrganizationId() orgId: string, @Param('id') id: string) {
    return this.inbox.markRead(user, orgId, id);
  }
}
