import { Body, Controller, Delete, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { OrgRole, SecurityEventType, SecuritySource } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsIP, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { SecurityService } from './security.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import type { Request } from 'express';

class SummaryQueryDto {
  @ApiPropertyOptional({ default: 24, description: 'Look-back window in hours (1-720)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  hours?: number;
}

class EventsQueryDto {
  @ApiPropertyOptional({ enum: SecurityEventType })
  @IsOptional()
  @IsEnum(SecurityEventType)
  type?: SecurityEventType;

  @ApiPropertyOptional({ enum: SecuritySource })
  @IsOptional()
  @IsEnum(SecuritySource)
  source?: SecuritySource;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIP()
  ip?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

class IpDetailQueryDto {
  @ApiPropertyOptional({ description: 'Re-run the ownership lookup instead of using the cache' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  refresh?: boolean;
}

class BlockIpDto {
  @IsIP()
  ip: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason: string;

  @ApiPropertyOptional({ description: 'Minutes; omit to block until unblocked' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(525_600)
  minutes?: number;
}

class TrustIpDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  cidr: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

@ApiTags('Security')
@ApiBearerAuth('JWT-auth')
@Controller('security')
@Roles(OrgRole.ADMIN)
export class SecurityController {
  constructor(private readonly security: SecurityService) {}

  private scope(orgId: string, user: JwtPayload) {
    return { orgId, isSuperAdmin: !!user?.isSuperAdmin };
  }

  @Get('summary')
  @ApiOperation({ summary: 'Attack overview: top source IPs with owner/country, targets, incidents, timeline' })
  summary(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Query() q: SummaryQueryDto) {
    return this.security.summary(this.scope(orgId, user), q.hours ?? 24);
  }

  @Get('events')
  @ApiOperation({ summary: 'Security events (failed logins, BMC logins, incidents, blocks)' })
  events(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Query() q: EventsQueryDto) {
    return this.security.listEvents(this.scope(orgId, user), { ...q, page: q.page ?? 1, limit: q.limit ?? 50 });
  }

  @Get('ip/:ip')
  @ApiOperation({ summary: 'Everything known about one source IP: owner, country, reverse DNS, activity' })
  ip(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Param('ip') ip: string, @Query() q: IpDetailQueryDto) {
    return this.security.ipDetail(this.scope(orgId, user), ip, !!q.refresh);
  }

  @Get('blocked')
  @ApiOperation({ summary: 'Currently blocked IP addresses' })
  blocked() {
    return this.security.listBlocked();
  }

  @Post('blocked')
  @ApiOperation({ summary: 'Block an IP address from reaching IronWatch' })
  block(@CurrentUser() user: JwtPayload, @Body() dto: BlockIpDto) {
    return this.security.blockIp(dto.ip, dto.reason, dto.minutes ?? null, 'manual', user?.sub);
  }

  @Delete('blocked/:ip')
  @ApiOperation({ summary: 'Unblock an IP address' })
  unblock(@Param('ip') ip: string) {
    return this.security.unblockIp(ip);
  }

  @Get('my-ip')
  @ApiOperation({ summary: 'The address this browser reaches IronWatch from' })
  myIp(@Req() req: Request) {
    return { ip: req.ip ?? null, trusted: req.ip ? this.security.isAllowlisted(req.ip) : false };
  }

  @Get('trusted')
  @ApiOperation({ summary: 'Addresses IronWatch never blocks automatically' })
  trusted() {
    return this.security.listTrusted();
  }

  @Post('trusted')
  @ApiOperation({ summary: 'Trust an IP or IPv4 range (office, VPN); lifts any block on it' })
  trust(@CurrentUser() user: JwtPayload, @Body() dto: TrustIpDto) {
    return this.security.addTrusted(dto.cidr, dto.note, user?.sub);
  }

  @Delete('trusted/:id')
  @ApiOperation({ summary: 'Stop trusting an address' })
  untrust(@Param('id') id: string) {
    return this.security.removeTrusted(id);
  }
}
