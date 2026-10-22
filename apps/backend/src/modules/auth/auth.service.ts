import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { AuthProvider, OrgRole } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { TokenService, TokenPair } from './token.service';
import { MfaService } from './mfa.service';
import { LdapService } from './ldap.service';
import { AuditService } from '../audit/audit.service';
import { SecurityService } from '../security/security.service';

import { LoginDto, LdapLoginDto } from './dto/login.dto';
import type { JwtPayload } from './interfaces/jwt-payload.interface';

export interface AuthResult {
  user: {
    id: string;
    email: string;
    username: string;
    firstName: string | null;
    lastName: string | null;
    isSuperAdmin: boolean;
    mfaEnabled: boolean;
    avatarUrl: string | null;
  };
  tokens: TokenPair;
  requiresMfa: boolean;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    role: OrgRole;
  }>;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly MAX_FAILED_ATTEMPTS = 5;
  private readonly LOCKOUT_MINUTES = 30;

  constructor(
    private prisma: PrismaService,
    private tokenService: TokenService,
    private mfaService: MfaService,
    private ldapService: LdapService,
    private configService: ConfigService,
    private auditService: AuditService,
    private security: SecurityService,
  ) {}

  async validateUser(login: string, password: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: login.toLowerCase() }, { username: login }],
        authProvider: { in: [AuthProvider.LOCAL, AuthProvider.LDAP] },
      },
    });

    if (!user || !user.passwordHash) return null;

    // Check if account is locked
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenException(
        `Account is temporarily locked. Try again after ${user.lockedUntil.toISOString()}`,
      );
    }

    const isValid = await argon2.verify(user.passwordHash, password);

    if (!isValid) {
      await this.incrementFailedAttempts(user.id);
      return null;
    }

    // Reset failed attempts on success
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });

    return user;
  }

  async login(
    loginDto: LoginDto,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuthResult> {
    const identifier = (loginDto.login || loginDto.email || loginDto.username || '').trim();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier.toLowerCase() },
          { username: identifier },
        ],
        isActive: true,
      },
      include: {
        memberships: {
          where: { isActive: true },
          include: { organization: true },
        },
      },
    });

    if (!user || !user.passwordHash) {
      this.reportLoginFailure(identifier, ipAddress, userAgent, 'unknown_user');
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      this.reportLoginFailure(identifier, ipAddress, userAgent, 'locked');
      throw new ForbiddenException(`Account is locked until ${user.lockedUntil.toISOString()}`);
    }

    const isValidPassword = await argon2.verify(user.passwordHash, loginDto.password);
    if (!isValidPassword) {
      await this.incrementFailedAttempts(user.id);
      this.reportLoginFailure(identifier, ipAddress, userAgent, 'bad_password');
      throw new UnauthorizedException('Invalid credentials');
    }

    // Validate MFA if enabled
    if (user.mfaEnabled) {
      if (!loginDto.mfaCode) {
        // Return partial response indicating MFA is required
        return {
          user: this.formatUser(user),
          tokens: null as unknown as TokenPair,
          requiresMfa: true,
          organizations: [],
        };
      }

      const isValidMfa = this.mfaService.verifyToken(loginDto.mfaCode, user.mfaSecret!);
      if (!isValidMfa) {
        // Check if it's a backup code
        try {
          const codeIndex = this.mfaService.validateBackupCode(
            loginDto.mfaCode,
            user.mfaBackupCodes,
          );
          // Remove used backup code
          const updatedCodes = [...user.mfaBackupCodes];
          updatedCodes.splice(codeIndex, 1);
          await this.prisma.user.update({
            where: { id: user.id },
            data: { mfaBackupCodes: updatedCodes },
          });
        } catch {
          throw new UnauthorizedException('Invalid MFA code');
        }
      }
    }

    // Get the org to use for the token
    const orgId = loginDto.organizationId || user.memberships[0]?.organizationId;
    const orgMembership = user.memberships.find((m) => m.organizationId === orgId);

    // Create session
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        token: sessionToken,
        userAgent,
        ipAddress,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    // Generate token pair
    const tokens = await this.tokenService.generateTokenPair(
      user.id,
      user.email,
      user.username,
      user.isSuperAdmin,
      orgId,
      orgMembership?.role,
      user.mfaEnabled,
      session.id,
    );

    // Update last login
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        lastLoginIp: ipAddress,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // Audit log
    await this.auditService.log({
      userId: user.id,
      orgId,
      action: 'LOGIN',
      resource: 'auth',
      resourceId: user.id,
      ipAddress,
      userAgent,
      metadata: { provider: user.authProvider },
    });

    return {
      user: this.formatUser(user),
      tokens,
      requiresMfa: false,
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role,
      })),
    };
  }

  /**
   * Exchanges a one-time portal link made by the billing system (WHMCS "Log in to panel") for a session. Works once,
   * within 60 seconds, only for an active CUSTOMER member without 2-step sign-in.
   */
  async ssoLogin(rawToken: string, ipAddress?: string, userAgent?: string): Promise<AuthResult> {
    const invalid = new UnauthorizedException('This sign-in link is not valid or has expired. Open the panel again from your billing account.');
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(rawToken ?? '')) throw invalid;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const row = await this.prisma.portalSsoToken.findUnique({ where: { tokenHash } });
    if (!row || row.usedAt || row.expiresAt < new Date()) throw invalid;
    // Mark used first: of two parallel uses only one wins
    const claimed = await this.prisma.portalSsoToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) throw invalid;

    const user = await this.prisma.user.findFirst({
      where: { id: row.userId, isActive: true },
      include: { memberships: { where: { isActive: true }, include: { organization: true } } },
    });
    const membership = user?.memberships.find((m) => m.organizationId === row.organizationId);
    if (!user || user.isSuperAdmin || user.mfaEnabled || membership?.role !== OrgRole.CUSTOMER || !membership.customerId) throw invalid;

    const session = await this.prisma.session.create({
      data: { userId: user.id, token: crypto.randomBytes(32).toString('hex'), userAgent, ipAddress, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    });
    const tokens = await this.tokenService.generateTokenPair(user.id, user.email, user.username, false, row.organizationId, membership.role, false, session.id);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginIp: ipAddress } });
    await this.auditService.log({ userId: user.id, orgId: row.organizationId, action: 'LOGIN', resource: 'auth', resourceId: user.id, ipAddress, userAgent, metadata: { provider: 'billing-sso', apiKeyId: row.apiKeyId } });
    return {
      user: this.formatUser(user),
      tokens,
      requiresMfa: false,
      organizations: [{ id: membership.organization.id, name: membership.organization.name, slug: membership.organization.slug, role: membership.role }],
    };
  }

  async ldapLogin(
    dto: LdapLoginDto,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<AuthResult> {
    const ldapUser = await this.ldapService.authenticate(dto.username, dto.password);

    // Upsert user from LDAP
    let user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: ldapUser.mail }, { externalId: ldapUser.uid }],
      },
      include: {
        memberships: {
          where: { isActive: true },
          include: { organization: true },
        },
      },
    });

    if (!user) {
      user = await this.prisma.user.create({
        data: {
          email: ldapUser.mail,
          username: ldapUser.uid,
          firstName: ldapUser.givenName || null,
          lastName: ldapUser.sn || null,
          isActive: true,
          authProvider: AuthProvider.LDAP,
          externalId: ldapUser.uid,
          emailVerified: true,
        },
        include: {
          memberships: {
            where: { isActive: true },
            include: { organization: true },
          },
        },
      });
    }

    const orgId = dto.organizationId || user.memberships[0]?.organizationId;
    const orgMembership = user.memberships.find((m) => m.organizationId === orgId);

    const tokens = await this.tokenService.generateTokenPair(
      user.id,
      user.email,
      user.username,
      user.isSuperAdmin,
      orgId,
      orgMembership?.role,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), lastLoginIp: ipAddress },
    });

    await this.auditService.log({
      userId: user.id,
      orgId,
      action: 'LOGIN',
      resource: 'auth',
      ipAddress,
      metadata: { provider: 'LDAP' },
    });

    return {
      user: this.formatUser(user),
      tokens,
      requiresMfa: false,
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role,
      })),
    };
  }

  async refreshTokens(rawRefreshToken: string, ipAddress?: string): Promise<TokenPair> {
    const tokens = await this.prisma.refreshToken.findMany({
      where: { isRevoked: false },
      include: { user: true },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    let matchedEntry = null;
    for (const entry of tokens) {
      const isMatch = await argon2.verify(entry.tokenHash, rawRefreshToken);
      if (isMatch) {
        matchedEntry = entry;
        break;
      }
    }

    if (!matchedEntry) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (matchedEntry.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    const user = matchedEntry.user;
    if (!user.isActive) {
      throw new UnauthorizedException('User account is inactive');
    }

    return this.tokenService.rotateRefreshToken(
      rawRefreshToken,
      user.id,
      user.email,
      user.username,
      user.isSuperAdmin,
    );
  }

  /** Changes the caller's password; every refresh token and every other session stops working. */
  async changePassword(userId: string, currentPassword: string, newPassword: string, sessionId?: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!user.passwordHash) throw new BadRequestException('This account signs in through LDAP or SSO; change the password there');
    if (!(await argon2.verify(user.passwordHash, currentPassword))) throw new BadRequestException('The current password is not correct');
    if (currentPassword === newPassword) throw new BadRequestException('Choose a password different from the current one');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await argon2.hash(newPassword), failedLoginAttempts: 0, lockedUntil: null } });
    await this.tokenService.revokeAllUserTokens(userId);
    await this.prisma.session.updateMany({ where: { userId, ...(sessionId && { id: { not: sessionId } }) }, data: { isActive: false } });
    await this.auditService.log({ userId, action: 'PASSWORD_CHANGE', resource: 'auth', resourceId: userId });
  }

  async logout(userId: string, sessionId?: string, logoutAll = false, rawRefreshToken?: string): Promise<void> {
    // The refresh token of this browser must stop working, or it could mint new access tokens
    if (rawRefreshToken && !logoutAll) {
      const candidates = await this.prisma.refreshToken.findMany({
        where: { userId, isRevoked: false },
        select: { id: true, tokenHash: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      for (const c of candidates) {
        if (await argon2.verify(c.tokenHash, rawRefreshToken).catch(() => false)) {
          await this.prisma.refreshToken.update({ where: { id: c.id }, data: { isRevoked: true } });
          break;
        }
      }
    }

    if (logoutAll) {
      await this.tokenService.revokeAllUserTokens(userId);
      await this.prisma.session.updateMany({
        where: { userId },
        data: { isActive: false },
      });
    } else if (sessionId) {
      await this.prisma.session.update({
        where: { id: sessionId },
        data: { isActive: false },
      }).catch(() => {/* session may not exist */});
    }

    await this.auditService.log({
      userId,
      action: 'LOGOUT',
      resource: 'auth',
      resourceId: userId,
    });
  }

  async setupMfa(userId: string): Promise<{ secret: string; qrCodeUrl: string; backupCodes: string[] }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) {
      throw new BadRequestException('MFA is already enabled');
    }

    const secret = this.mfaService.generateSecret();
    const setupData = await this.mfaService.generateSetupData(user.email, secret);

    // Store secret temporarily (not activated until verified)
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecret: secret },
    });

    return setupData;
  }

  async verifyAndEnableMfa(userId: string, code: string): Promise<{ backupCodes: string[] }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    if (!user.mfaSecret) {
      throw new BadRequestException('MFA setup not initiated');
    }

    if (!this.mfaService.verifyToken(code, user.mfaSecret)) {
      throw new BadRequestException('Invalid MFA code');
    }

    const backupCodes = this.mfaService.generateBackupCodes();
    const hashedCodes = backupCodes.map((c) => this.mfaService.hashBackupCode(c));

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaEnabled: true,
        mfaBackupCodes: hashedCodes,
      },
    });

    return { backupCodes };
  }

  async disableMfa(userId: string, code: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new BadRequestException('MFA is not enabled');
    }

    if (!this.mfaService.verifyToken(code, user.mfaSecret)) {
      throw new BadRequestException('Invalid MFA code');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaEnabled: false,
        mfaSecret: null,
        mfaBackupCodes: [],
      },
    });
  }

  async handleSsoCallback(ssoUser: any, ipAddress?: string): Promise<AuthResult> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { email: ssoUser.email },
      include: {
        memberships: {
          where: { isActive: true },
          include: { organization: true },
        },
      },
    });

    const orgId = user.memberships[0]?.organizationId;
    const orgMembership = user.memberships[0];

    const sessionToken = require('crypto').randomBytes(32).toString('hex');
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        token: sessionToken,
        ipAddress,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    const tokens = await this.tokenService.generateTokenPair(
      user.id,
      user.email,
      user.username,
      user.isSuperAdmin,
      orgId,
      orgMembership?.role,
      false,
      session.id,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), lastLoginIp: ipAddress },
    });

    await this.auditService.log({
      userId: user.id,
      orgId,
      action: 'LOGIN',
      resource: 'auth',
      ipAddress,
      metadata: { provider: user.authProvider },
    });

    return {
      user: this.formatUser(user),
      tokens,
      requiresMfa: false,
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role,
      })),
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          where: { isActive: true },
          include: { organization: true },
        },
      },
    });

    return {
      ...this.formatUser(user),
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        logoUrl: m.organization.logoUrl,
        role: m.role,
      })),
    };
  }

  /** Feeds attack detection; never delays or breaks the login response. */
  private reportLoginFailure(
    identifier: string,
    ip: string | undefined,
    userAgent: string | undefined,
    reason: 'unknown_user' | 'bad_password' | 'locked',
  ) {
    void this.security
      .recordLoginFailure({ identifier, ip, userAgent, reason })
      .catch((err) => this.logger.warn(`Security recording failed: ${err instanceof Error ? err.message : err}`));
  }

  private async incrementFailedAttempts(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { failedLoginAttempts: true },
    });

    const attempts = (user?.failedLoginAttempts || 0) + 1;
    const shouldLock = attempts >= this.MAX_FAILED_ATTEMPTS;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil: shouldLock
          ? new Date(Date.now() + this.LOCKOUT_MINUTES * 60 * 1000)
          : null,
      },
    });
  }

  private formatUser(user: {
    id: string;
    email: string;
    username: string;
    firstName: string | null;
    lastName: string | null;
    isSuperAdmin: boolean;
    mfaEnabled: boolean;
    avatarUrl: string | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      isSuperAdmin: user.isSuperAdmin,
      mfaEnabled: user.mfaEnabled,
      avatarUrl: user.avatarUrl,
    };
  }
}
