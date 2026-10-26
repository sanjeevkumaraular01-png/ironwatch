import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';

const VALID_DAYS = 7;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Invitations for people who have no IronWatch account yet: the account is created without a password and
 * a one-time link (valid 7 days) lets the person choose their own. Only the link's hash is stored.
 */
@Injectable()
export class InvitesService {
  private readonly logger = new Logger(InvitesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** New link for an invited person (an older link stops working). */
  async issue(userId: string, orgName: string, invitedBy?: string) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + VALID_DAYS * 86_400_000);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordResetToken: hash(token), passwordResetExpiry: expiresAt },
      select: { email: true },
    });
    const emailed = await this.email(user.email, token, orgName, invitedBy);
    return { token, expiresAt, emailed };
  }

  private async email(to: string, token: string, orgName: string, invitedBy?: string) {
    const base = (this.config.get<string>('app.url') ?? '').replace(/\/$/, '');
    if (!this.notifications?.emailConfigured || !/^https?:\/\//.test(base) || /localhost/.test(base)) return false;
    try {
      return await this.notifications.sendEmail(
        to,
        `You are invited to Webyne IronWatch (${orgName})`,
        [
          `${invitedBy ?? 'An administrator'} invited you to Webyne IronWatch, ${orgName}.`,
          '',
          `Choose your password here (the link works once, for ${VALID_DAYS} days):`,
          `${base}/invite/${token}`,
          '',
          'If you did not expect this, ignore this email.',
        ].join('\n'),
      );
    } catch (err) {
      this.logger.warn(`Invitation email to ${to} failed: ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  private async find(token: string) {
    if (!/^[A-Za-z0-9_-]{30,60}$/.test(token)) return null;
    const user = await this.prisma.user.findFirst({
      where: { passwordResetToken: hash(token), passwordResetExpiry: { gt: new Date() }, passwordHash: null, isActive: true },
      select: { id: true, email: true, firstName: true, lastName: true, memberships: { where: { isActive: true }, select: { organization: { select: { id: true, name: true } } }, take: 1 } },
    });
    return user;
  }

  /** What the invitation page shows before the person sets a password. */
  async describe(token: string) {
    const user = await this.find(token);
    if (!user) throw new NotFoundException('This invitation link is not valid any more. Ask your administrator for a new one.');
    return { email: user.email, firstName: user.firstName, lastName: user.lastName, organization: user.memberships[0]?.organization.name ?? null };
  }

  async accept(token: string, input: { password: string; firstName?: string; lastName?: string }) {
    const user = await this.find(token);
    if (!user) throw new NotFoundException('This invitation link is not valid any more. Ask your administrator for a new one.');
    if (input.password.toLowerCase().includes(user.email.split('@')[0].toLowerCase())) throw new BadRequestException('The password must not contain your email name');
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await argon2.hash(input.password),
        passwordResetToken: null,
        passwordResetExpiry: null,
        emailVerified: true,
        ...(input.firstName?.trim() && { firstName: input.firstName.trim() }),
        ...(input.lastName?.trim() && { lastName: input.lastName.trim() }),
      },
    });
    void this.audit?.log({ userId: user.id, orgId: user.memberships[0]?.organization.id, action: 'INVITE_ACCEPTED', resource: 'user', resourceId: user.id });
    return { email: user.email };
  }
}
