import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags, ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';

import { AuthService } from './auth.service';
import { ChangePasswordDto, LdapLoginDto, LoginDto, RefreshTokenDto, SsoLoginDto, VerifyMfaDto } from './dto/login.dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PortalRoute } from '../../common/decorators/portal-route.decorator';
import { OrgRole } from '@prisma/client';
import type { JwtPayload } from './interfaces/jwt-payload.interface';

/** Scope of the refresh-token cookie: the auth endpoints that need it (refresh, logout). */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Login with email/username and password' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      loginDto,
      req.ip,
      req.headers['user-agent'],
    );

    if (!result.requiresMfa && result.tokens) {
      res.cookie('access_token', result.tokens.accessToken, {
        httpOnly: true,
        secure: req.secure, // true behind HTTPS (trust proxy reads X-Forwarded-Proto)
        sameSite: 'strict',
        maxAge: result.tokens.expiresIn * 1000,
      });
      res.cookie('refresh_token', result.tokens.refreshToken, {
        httpOnly: true,
        secure: req.secure, // true behind HTTPS (trust proxy reads X-Forwarded-Proto)
        sameSite: 'strict',
        // Sent to /auth/refresh and /auth/logout (which revokes it), nowhere else
        path: REFRESH_COOKIE_PATH,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
    }

    return result;
  }

  @Public()
  @Post('sso')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Sign in to the customer portal with a one-time link from the billing system' })
  async sso(@Body() dto: SsoLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.ssoLogin(dto.token, req.ip, req.headers['user-agent']);
    res.cookie('access_token', result.tokens.accessToken, {
      httpOnly: true,
      secure: req.secure,
      sameSite: 'strict',
      maxAge: result.tokens.expiresIn * 1000,
    });
    res.cookie('refresh_token', result.tokens.refreshToken, {
      httpOnly: true,
      secure: req.secure,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return result;
  }

  @Public()
  @Get('ldap/enabled')
  @ApiOperation({ summary: 'Whether directory (LDAP / Active Directory) sign-in is switched on' })
  ldapEnabled() {
    return { enabled: this.authService.ldapEnabled() };
  }

  @Public()
  @Post('ldap/login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Login with LDAP / Active Directory credentials' })
  async ldapLogin(
    @Body() dto: LdapLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.ldapLogin(dto, req.ip, req.headers['user-agent']);

    if (result.tokens) {
      res.cookie('access_token', result.tokens.accessToken, {
        httpOnly: true,
        secure: req.secure, // true behind HTTPS (trust proxy reads X-Forwarded-Proto)
        sameSite: 'strict',
        maxAge: result.tokens.expiresIn * 1000,
      });
    }

    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using refresh token' })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = dto.refreshToken || req.cookies?.refresh_token;
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const tokens = await this.authService.refreshTokens(refreshToken, req.ip);

    res.cookie('access_token', tokens.accessToken, {
      httpOnly: true,
      secure: req.secure, // true behind HTTPS (trust proxy reads X-Forwarded-Proto)
      sameSite: 'strict',
      maxAge: tokens.expiresIn * 1000,
    });

    return tokens;
  }

  @PortalRoute()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Logout from current session' })
  async logout(
    @CurrentUser() user: JwtPayload,
    @Body() body: { logoutAll?: boolean; refreshToken?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = body?.refreshToken || req.cookies?.refresh_token;
    await this.authService.logout(user.sub, user.sessionId, body?.logoutAll, refreshToken);

    res.clearCookie('access_token');
    res.clearCookie('refresh_token', { path: REFRESH_COOKIE_PATH });
    res.clearCookie('refresh_token', { path: '/api/v1/auth/refresh' }); // cookies set by older versions

    return { message: 'Logged out successfully' };
  }

  @PortalRoute()
  @Get('me')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get current authenticated user profile' })
  async getMe(@CurrentUser() user: JwtPayload) {
    return this.authService.getMe(user.sub);
  }

  @PortalRoute()
  @PortalRoute()
  @Post('password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Change your own password (signs out your other sessions)' })
  async changePassword(@CurrentUser() user: JwtPayload, @Body() dto: ChangePasswordDto) {
    await this.authService.changePassword(user.sub, dto.currentPassword, dto.newPassword, user.sessionId);
    return { message: 'Password changed. Other devices have been signed out.' };
  }

  @Post('mfa/setup')
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Initialize MFA setup - returns QR code and secret' })
  async setupMfa(@CurrentUser() user: JwtPayload) {
    return this.authService.setupMfa(user.sub);
  }

  @PortalRoute()
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Verify MFA code and enable MFA for the account' })
  async verifyMfa(@CurrentUser() user: JwtPayload, @Body() dto: VerifyMfaDto) {
    return this.authService.verifyAndEnableMfa(user.sub, dto.code);
  }

  @PortalRoute()
  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Disable MFA (requires valid MFA code to confirm)' })
  async disableMfa(@CurrentUser() user: JwtPayload, @Body() dto: VerifyMfaDto) {
    await this.authService.disableMfa(user.sub, dto.code);
    return { message: 'MFA disabled successfully' };
  }

  @Post('ldap/test')
  @Roles(OrgRole.ADMIN)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Test LDAP server connectivity with given settings' })
  async testLdap(
    @Body() body: { host: string; port: number; bindDn: string; bindPassword: string; useTls?: boolean },
  ) {
    try {
      const { Client } = await import('ldapts');
      const url = `${body.useTls ? 'ldaps' : 'ldap'}://${body.host}:${body.port || 389}`;
      const client = new Client({ url, timeout: 5000, connectTimeout: 5000 });
      await client.bind(body.bindDn, body.bindPassword);
      await client.unbind();
      return { success: true, message: 'LDAP connection successful' };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      return { success: false, message: msg };
    }
  }

  @Public()
  @Get('saml/login')
  @UseGuards()
  @ApiOperation({ summary: 'Initiate SAML SSO login' })
  samlLogin() {
    // Handled by passport-saml strategy redirect
  }

  @Public()
  @Post('saml/callback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'SAML SSO callback endpoint' })
  async samlCallback(
    @Req() req: Request & { user: any },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!req.user) {
      return (res as any).redirect('/login?error=saml_failed');
    }
    const result = await this.authService.handleSsoCallback(req.user, req.ip);
    return (res as any).redirect(
      `/dashboard?token=${result.tokens.accessToken}`,
    );
  }
}
