import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OrgRole } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Request } from 'express';
import { ApiKeysService } from './api-keys.service';
import { API_KEY_SCOPES } from '../../common/access/access-rules';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class CreateKeyDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
  @IsArray() @ArrayMinSize(1) @IsIn(API_KEY_SCOPES as unknown as string[], { each: true }) scopes: string[];
  @IsOptional() @IsString() @MaxLength(40) customerId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(50, { each: true }) allowedIps?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(3650) expiresInDays?: number;
  @IsString() @IsNotEmpty() @MaxLength(200) password: string;
  @IsOptional() @IsString() @MaxLength(12) code?: string;
}

/** Managing the organization's API keys (admins). */
@ApiTags('API keys')
@ApiBearerAuth('JWT-auth')
@Roles(OrgRole.ADMIN)
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @Get()
  list(@OrganizationId() orgId: string) {
    return this.keys.list(orgId);
  }

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a key (needs your password and 2-step code); the key is returned once' })
  create(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Body() dto: CreateKeyDto, @Req() req: Request) {
    return this.keys.create(orgId, user, dto, req.ip);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revoke a key at once' })
  revoke(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Req() req: Request) {
    return this.keys.revoke(id, orgId, user, req.ip);
  }
}
