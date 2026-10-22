import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OrgRole } from '@prisma/client';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { VaultService } from './vault.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class RevealDto {
  @IsString() @IsNotEmpty() @MaxLength(200) password: string;
  @IsOptional() @IsString() @MaxLength(12) code?: string;
}

class PolicyDto {
  @IsIn([0, 30, 60, 90]) days: number;
}

@ApiTags('Password vault')
@ApiBearerAuth('JWT-auth')
@Controller('vault')
@Roles(OrgRole.ADMIN)
export class VaultController {
  constructor(private readonly vault: VaultService) {}

  @Get('credentials')
  @ApiOperation({ summary: 'BMC logins with weak/default password flags and rotation state (never the passwords)' })
  async list(@OrganizationId() orgId: string) {
    return { rotationDays: await this.vault.rotationDays(orgId), items: await this.vault.list(orgId) };
  }

  @Post('credentials/:id/rotate')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Set a new random password on the BMC, confirm it, and store it' })
  rotate(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.vault.rotate(id, orgId, user);
  }

  @Post('credentials/:id/reveal')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.OWNER)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Show a stored BMC password (owner; needs your password and 2-step code)' })
  reveal(@Param('id') id: string, @Body() dto: RevealDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Req() req: Request) {
    return this.vault.reveal(id, orgId, user, dto, req.ip);
  }

  @Put('policy')
  @Roles(OrgRole.OWNER)
  @ApiOperation({ summary: 'Rotate BMC passwords automatically every 30/60/90 days (0 = off)' })
  policy(@Body() dto: PolicyDto, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.vault.setRotationDays(orgId, dto.days, user);
  }
}
