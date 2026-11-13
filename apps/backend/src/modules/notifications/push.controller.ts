import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { PortalRoute } from '../../common/decorators/portal-route.decorator';
import { PUSH_SEVERITIES, PushService } from './push.service';

class SubscribeDto {
  @IsUrl({ protocols: ['https'], require_tld: false }) @MaxLength(1000) endpoint: string;
  @IsString() @MaxLength(200) p256dh: string;
  @IsString() @MaxLength(100) auth: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
  @IsOptional() @IsIn(PUSH_SEVERITIES) minSeverity?: string;
}
class UpdateDto {
  @IsIn(PUSH_SEVERITIES) minSeverity: string;
}
class MobileRegisterDto {
  /** The FCM registration token */
  @IsString() @IsNotEmpty() @MaxLength(4096) token: string;
  @IsOptional() @IsIn(['android', 'ios']) platform?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
  @IsOptional() @IsString() @MaxLength(40) appVersion?: string;
  @IsOptional() @IsIn(PUSH_SEVERITIES) minSeverity?: string;
}
class MobileTokenDto {
  @IsString() @IsNotEmpty() @MaxLength(4096) token: string;
}

/** This person's devices that get alerts as push notifications. Customers may use it too (portal). */
@ApiTags('Push notifications')
@ApiBearerAuth('JWT-auth')
@PortalRoute()
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('public-key')
  @ApiOperation({ summary: 'Key the browser needs to subscribe' })
  publicKey() {
    return this.push.publicKey();
  }

  @Get('devices')
  devices(@CurrentUser('sub') userId: string, @OrganizationId() orgId: string) {
    return this.push.list(userId, orgId);
  }

  @Post('devices')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  subscribe(@CurrentUser('sub') userId: string, @OrganizationId() orgId: string, @Body() dto: SubscribeDto) {
    return this.push.subscribe(userId, orgId, dto);
  }

  @Patch('devices/:id')
  update(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: UpdateDto) {
    return this.push.update(id, userId, dto.minSeverity);
  }

  @Delete('devices/:id')
  remove(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.push.remove(id, userId);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  test(@CurrentUser('sub') userId: string, @OrganizationId() orgId: string) {
    return this.push.test(userId, orgId);
  }

  // ── The Android app (Firebase Cloud Messaging) ─────────────────────────────

  @Get('mobile/config')
  @ApiOperation({ summary: 'Whether phones can register for push (a Firebase project is set up)' })
  mobileConfig() {
    return this.push.mobileConfig();
  }

  @Get('mobile/devices')
  mobileDevices(@CurrentUser('sub') userId: string, @OrganizationId() orgId: string) {
    return this.push.listMobile(userId, orgId);
  }

  @Post('mobile/devices')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'The app registers (or refreshes) its FCM token' })
  registerMobile(@CurrentUser('sub') userId: string, @OrganizationId() orgId: string, @Body() dto: MobileRegisterDto) {
    return this.push.registerMobile(userId, orgId, dto);
  }

  @Patch('mobile/devices/:id')
  updateMobile(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: UpdateDto) {
    return this.push.updateMobile(id, userId, dto.minSeverity);
  }

  @Delete('mobile/devices/:id')
  removeMobile(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.push.removeMobile(id, userId);
  }

  @Post('mobile/unregister')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The app hands its token back on sign-out' })
  unregisterMobile(@CurrentUser('sub') userId: string, @Body() dto: MobileTokenDto) {
    return this.push.unregisterMobile(userId, dto.token);
  }
}
