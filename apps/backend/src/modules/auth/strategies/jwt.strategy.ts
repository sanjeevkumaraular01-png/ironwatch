import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';
import { PrismaService } from '../../../prisma/prisma.service';
import { assertCookieRequestFromApp, hasBearer } from '../../../common/utils/web-client';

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
    // Signed in by the cookie alone (the browser): a change must come from the IronWatch app (CSRF, IW-AUD-017)
    if (!hasBearer(req)) assertCookieRequestFromApp(req);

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
    // The role always comes from the current membership, never from the token, so removing someone
    // or lowering their role takes effect on their next request.
    const header = req.headers['x-organization-id'];
    const requested = typeof header === 'string' && header.trim() ? header.trim() : undefined;
    let orgId = requested ?? payload.orgId;
    let orgRole: typeof payload.orgRole;
    if (orgId) {
      const membership = await this.prisma.organizationMember.findFirst({
        where: { userId: user.id, organizationId: orgId, isActive: true },
        select: { role: true },
      });
      if (membership) orgRole = membership.role;
      else if (!user.isSuperAdmin) throw new ForbiddenException('You are not a member of this organization');
    } else if (!user.isSuperAdmin) {
      // A token without an organization (e.g. a refreshed one) works in the person's first organization.
      // Never without one: a missing orgId means "no tenant filter" further down, i.e. every organization's data.
      const membership = await this.prisma.organizationMember.findFirst({
        where: { userId: user.id, isActive: true },
        orderBy: { joinedAt: 'asc' },
        select: { organizationId: true, role: true },
      });
      if (!membership) throw new ForbiddenException('You are not a member of any organization');
      orgId = membership.organizationId;
      orgRole = membership.role;
    }

    // Organizations can require 2-step sign-in for owners and admins (and super admins working in them)
    let mfaSetupRequired = false;
    if (orgId && !user.mfaEnabled && (user.isSuperAdmin || orgRole === 'OWNER' || orgRole === 'ADMIN')) {
      const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
      mfaSetupRequired = (org?.settings as { security?: { requireAdminMfa?: boolean } } | null)?.security?.requireAdminMfa === true;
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
      mfaSetupRequired,
    };
  }
}
