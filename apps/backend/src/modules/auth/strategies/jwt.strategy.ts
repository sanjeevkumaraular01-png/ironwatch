import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (req: Request) => {
          return req?.cookies?.access_token || null;
        },
      ]),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('jwt.secret'),
      issuer: 'nexusbmc',
      audience: 'nexusbmc-users',
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload): Promise<JwtPayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        username: true,
        isActive: true,
        isSuperAdmin: true,
        mfaEnabled: true,
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive or does not exist');
    }

    // A logged-out session ends its access tokens at once instead of when they expire
    if (payload.sessionId) {
      const session = await this.prisma.session.findUnique({
        where: { id: payload.sessionId },
        select: { isActive: true, expiresAt: true },
      });
      if (!session || !session.isActive || session.expiresAt < new Date()) {
        throw new UnauthorizedException('Your session has ended. Please sign in again.');
      }
    }

    // The UI may switch organizations with the X-Organization-Id header. Only honour it for
    // organizations the user actually belongs to, and use the role from that membership.
    let orgId = payload.orgId;
    let orgRole = payload.orgRole;
    const header = req.headers['x-organization-id'];
    const requested = typeof header === 'string' && header.trim() ? header.trim() : undefined;
    if (requested && requested !== payload.orgId) {
      const membership = await this.prisma.organizationMember.findFirst({
        where: { userId: user.id, organizationId: requested, isActive: true },
        select: { role: true },
      });
      if (membership) {
        orgId = requested;
        orgRole = membership.role;
      } else if (user.isSuperAdmin) {
        orgId = requested;
      } else {
        throw new ForbiddenException('You are not a member of this organization');
      }
    }

    return {
      sub: user.id,
      email: user.email,
      username: user.username,
      isSuperAdmin: user.isSuperAdmin,
      orgId,
      orgRole,
      mfaVerified: payload.mfaVerified,
      sessionId: payload.sessionId,
    };
  }
}
