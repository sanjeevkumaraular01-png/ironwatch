import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { OrgRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { JwtPayload } from './interfaces/jwt-payload.interface';
import { requestContext } from '../../common/access/access.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

@Injectable()
export class TokenService {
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
    const refreshTokenHash = await argon2.hash(refreshTokenRaw);
    const family = crypto.randomBytes(16).toString('hex');

    const userAgent = String(requestContext.getStore()?.req.headers['user-agent'] ?? '');
    const refreshExpiresIn = /IronWatchAndroid\//.test(userAgent)
      ? this.configService.get<string>('jwt.refreshExpiresInApp', '30d')
      : this.configService.get<string>('jwt.refreshExpiresIn', '7d');
    const expiresAt = this.parseExpiry(refreshExpiresIn);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: refreshTokenHash,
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
    };
  }

  async rotateRefreshToken(
    rawToken: string,
    userId: string,
    email: string,
    username: string,
    isSuperAdmin: boolean,
    orgId?: string,
    orgRole?: OrgRole,
  ): Promise<TokenPair> {
    const tokens = await this.prisma.refreshToken.findMany({
      where: { userId, isRevoked: false },
      orderBy: { createdAt: 'desc' },
    });

    let matchedToken = null;
    for (const token of tokens) {
      const isMatch = await argon2.verify(token.tokenHash, rawToken);
      if (isMatch) {
        matchedToken = token;
        break;
      }
    }

    if (!matchedToken) {
      // Potential token reuse - revoke entire family
      await this.prisma.refreshToken.updateMany({
        where: { userId, isRevoked: false },
        data: { isRevoked: true },
      });
      throw new Error('Refresh token is invalid or has been reused');
    }

    // Revoke used token
    await this.prisma.refreshToken.update({
      where: { id: matchedToken.id },
      data: { isRevoked: true },
    });

    // Check expiry
    if (matchedToken.expiresAt < new Date()) {
      throw new Error('Refresh token has expired');
    }

    return this.generateTokenPair(userId, email, username, isSuperAdmin, orgId, orgRole);
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true },
    });
  }

  async revokeToken(tokenHash: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, isRevoked: false },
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
