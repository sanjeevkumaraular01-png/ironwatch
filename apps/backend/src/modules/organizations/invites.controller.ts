import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { AcceptInviteDto } from '../auth/dto/login.dto';
import { InvitesService } from './invites.service';

/** The invitation link: shows who is invited and lets them choose a password. No sign-in needed. */
@ApiTags('Invitations')
@Public()
@Throttle({ default: { limit: 10, ttl: 60_000 } })
@Controller('invites')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get(':token')
  @ApiOperation({ summary: 'Who an invitation link is for' })
  describe(@Param('token') token: string) {
    return this.invites.describe(token);
  }

  @Post(':token/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Choose a password and activate the account' })
  accept(@Param('token') token: string, @Body() dto: AcceptInviteDto) {
    return this.invites.accept(token, dto);
  }
}
