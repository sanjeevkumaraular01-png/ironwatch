import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { OrgRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { JwtPayload } from './interfaces/jwt-payload.interface';
import { requestContext } from '../../common/access/access.service';
import { Tracked } from '../../common/ops/ops-registry';

/**
 * How a refresh token is stored: SHA-256 of the raw value. The raw value is 64 random bytes, so a
 * slow password hash adds nothing, and this one can be found through the unique index on tokenHash
 * instead of trying argon2 on every stored token (which let anyone keep the CPU busy, IW-AUD-006).
 */
export const refreshTokenHash = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

/** Raw refresh tokens are 128 hex characters; anything else is refused without a database look-up. */
const RAW_TOKEN = /^[0-9a-f]{128}$/;

/** Tokens issued before the SHA-256 change were stored as argon2 hashes; at most this many are tried. */
const LEGACY_LIMIT = 20;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  /** When the refresh token stops working (7 days, 30 for the phone app): the refresh cookie lives as long */
  refreshExpiresAt?: Date;
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private jwtService: JwtService,
    private configService: ConfigService,
    private prisma: PrismaService,
  ) {}

  async generateTokenPair(
    userId: string,
    email: string,
    username: string,
    isSuperAdmin: boolean,
    orgId?: string,
    orgRole?: OrgRole,
    mfaVerified = false,
    sessionId?: string,
  ): Promise<TokenPair> {
    const payload: JwtPayload = {
      sub: userId,
      email,
      username,
      isSuperAdmin,
      orgId,
      orgRole,
      mfaVerified,
      sessionId,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('jwt.secret'),
      expiresIn: this.configService.get<string>('jwt.expiresIn', '15m'),
    });

    const refreshTokenRaw = crypto.randomBytes(64).toString('hex');
    const family = crypto.randomBytes(16).toString('hex');

    const userAgent = String(requestContext.getStore()?.req.headers['user-agent'] ?? '');
    const refreshExpiresIn = /IronWatchAndroid\//.test(userAgent)
      ? this.configService.get<string>('jwt.refreshExpiresInApp', '30d')
      : this.configService.get<string>('jwt.refreshExpiresIn', '7d');
    const expiresAt = this.parseExpiry(refreshExpiresIn);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: refreshTokenHash(refreshTokenRaw),
        family,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken: refreshTokenRaw,
      expiresIn: this.parseExpirySeconds(
        this.configService.get<string>('jwt.expiresIn', '15m'),
      ),
      refreshExpiresAt: expiresAt,
    };
  }

  /**
   * The stored, not revoked refresh token for this raw value (with its user), or null. Old argon2-hashed
   * tokens are still accepted while they are valid: only those, newest first, at most LEGACY_LIMIT, and
   * none at all once the last one has expired (30 days after this change).
   */
  async findActive(rawToken: string) {
    if (typeof rawToken !== 'string' || !RAW_TOKEN.test(rawToken)) return null;
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: refreshTokenHash(rawToken) }, include: { user: true } });
    if (row) return row.isRevoked ? null : row;
    const legacy = await this.prisma.refreshToken.findMany({
      where: { isRevoked: false, expiresAt: { gt: new Date() }, tokenHash: { startsWith: '$argon2' } },
      include: { user: true },
      orderBy: { createdAt: 'desc' },
      take: LEGACY_LIMIT,
    });
    for (const entry of legacy) {
      if (await argon2.verify(entry.tokenHash, rawToken).catch(() => false)) return entry;
    }
    return null;
  }

  /**
   * Uses up a refresh token found by findActive() and issues a new pair. A token can be used once:
   * when two requests race with the same token, only the first one gets new tokens.
   */
  async rotateRefreshToken(
    entry: { id: string; expiresAt: Date },
    userId: string,
    email: string,
    username: string,
    isSuperAdmin: boolean,
    orgId?: string,
    orgRole?: OrgRole,
  ): Promise<TokenPair> {
    const { count } = await this.prisma.refreshToken.updateMany({ where: { id: entry.id, isRevoked: false }, data: { isRevoked: true } });
    if (!count) throw new UnauthorizedException('Refresh token has already been used');
    if (entry.expiresAt < new Date()) throw new UnauthorizedException('Refresh token has expired');
    return this.generateTokenPair(userId, email, username, isSuperAdmin, orgId, orgRole);
  }

  /** Expired tokens, and revoked ones older than a day, are of no use to anybody: deleted nightly. */
  @Cron('0 15 2 * * *')
  @Tracked('Refresh-token cleanup', 'daily 02:15')
  async pruneRefreshTokens() {
    const now = Date.now();
    const { count } = await this.prisma.refreshToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date(now) } }, { isRevoked: true, createdAt: { lt: new Date(now - 24 * 3600_000) } }] },
    });
    if (count) this.logger.log(`Deleted ${count} expired or revoked refresh tokens`);
    return count;
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true },
    });
  }

  private parseExpiry(expiry: string): Date {
    const match = expiry.match(/^(\d+)([smhd])$/);
    if (!match) throw new Error(`Invalid expiry format: ${expiry}`);

    const amount = parseInt(match[1], 10);
    const unit = match[2];
    const now = new Date();

    switch (unit) {
      case 's':
        return new Date(now.getTime() + amount * 1000);
      case 'm':
        return new Date(now.getTime() + amount * 60 * 1000);
      case 'h':
        return new Date(now.getTime() + amount * 60 * 60 * 1000);
      case 'd':
        return new Date(now.getTime() + amount * 24 * 60 * 60 * 1000);
      default:
        throw new Error(`Unknown time unit: ${unit}`);
    }
  }

  private parseExpirySeconds(expiry: string): number {
    const match = expiry.match(/^(\d+)([smhd])$/);
    if (!match) return 900;

    const amount = parseInt(match[1], 10);
    const unit = match[2];

    switch (unit) {
      case 's':
        return amount;
      case 'm':
        return amount * 60;
      case 'h':
        return amount * 60 * 60;
      case 'd':
        return amount * 24 * 60 * 60;
      default:
        return 900;
    }
  }
}
