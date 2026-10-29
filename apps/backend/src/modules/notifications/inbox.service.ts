import { Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { Tracked } from '../../common/ops/ops-registry';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

export const INBOX_KEEP_DAYS = 90;
const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'];

/**
 * Notification center: the notices IronWatch has sent, per person with read / unread. The same people see a notice as
 * get it on their phone: about a server → who may see that server; anything else → owners and admins (super admins
 * also see notices about IronWatch itself).
 */
@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  private async visible(user: JwtPayload, orgId: string): Promise<Prisma.AppNotificationWhereInput> {
    const since = { createdAt: { gt: new Date(Date.now() - INBOX_KEEP_DAYS * 86_400_000) } };
    if (user.isSuperAdmin || user.orgRole === 'OWNER' || user.orgRole === 'ADMIN') {
      return { ...since, OR: [{ organizationId: orgId }, ...(user.isSuperAdmin ? [{ organizationId: null }] : [])] };
    }
    const access = await this.access.current();
    if (access && !access.unrestricted) {
      const ids = (await this.prisma.asset.findMany({ where: { organizationId: orgId, ...(access.where ?? {}) }, select: { id: true } })).map((a) => a.id);
      return { ...since, organizationId: orgId, assetId: { in: ids } };
    }
    return { ...since, organizationId: orgId, assetId: { not: null } };
  }

  private async unreadWhere(user: JwtPayload, orgId: string): Promise<Prisma.AppNotificationWhereInput> {
    const me = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { notificationsSeenAt: true } });
    return {
      AND: [
        await this.visible(user, orgId),
        { reads: { none: { userId: user.sub } } },
        ...(me?.notificationsSeenAt ? [{ createdAt: { gt: me.notificationsSeenAt } }] : []),
      ],
    };
  }

  async list(user: JwtPayload, orgId: string, q: { before?: string; limit?: number; unread?: boolean; severity?: string }) {
    const take = Math.min(Math.max(q.limit ?? 30, 1), 100);
    const base = q.unread ? await this.unreadWhere(user, orgId) : await this.visible(user, orgId);
    const where: Prisma.AppNotificationWhereInput = {
      AND: [
        base,
        ...(q.before ? [{ createdAt: { lt: new Date(q.before) } }] : []),
        ...(q.severity && SEVERITIES.includes(q.severity) ? [{ severity: q.severity }] : []),
      ],
    };
    const [rows, me, unread] = await Promise.all([
      this.prisma.appNotification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: take + 1,
        include: { reads: { where: { userId: user.sub }, select: { readAt: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: user.sub }, select: { notificationsSeenAt: true } }),
      this.unreadCount(user, orgId),
    ]);
    const seen = me?.notificationsSeenAt;
    return {
      items: rows.slice(0, take).map(({ reads, ...n }) => ({ ...n, read: reads.length > 0 || (!!seen && n.createdAt <= seen) })),
      more: rows.length > take,
      unread,
    };
  }

  async unreadCount(user: JwtPayload, orgId: string) {
    return this.prisma.appNotification.count({ where: await this.unreadWhere(user, orgId) });
  }

  async markRead(user: JwtPayload, orgId: string, id: string) {
    const n = await this.prisma.appNotification.findFirst({ where: { AND: [{ id }, await this.visible(user, orgId)] }, select: { id: true } });
    if (!n) throw new NotFoundException('Notification not found');
    await this.prisma.appNotificationRead.upsert({ where: { userId_notificationId: { userId: user.sub, notificationId: id } }, create: { userId: user.sub, notificationId: id }, update: {} });
    return { unread: await this.unreadCount(user, orgId) };
  }

  async markAllRead(user: JwtPayload) {
    await this.prisma.user.update({ where: { id: user.sub }, data: { notificationsSeenAt: new Date() } });
    // Single reads before that moment are no longer needed
    await this.prisma.appNotificationRead.deleteMany({ where: { userId: user.sub } });
    return { unread: 0 };
  }

  @Cron('0 50 3 * * *')
  @Tracked(`Notification center: delete after ${INBOX_KEEP_DAYS} days`, 'daily')
  async prune() {
    await this.prisma.appNotification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - INBOX_KEEP_DAYS * 86_400_000) } } });
  }
}
