import { ForbiddenException, Injectable, NestMiddleware, NotFoundException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'async_hooks';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Access, AssetAction, AssetFacts, buildAccess, buildKeyAccess } from './access-rules';

interface Store {
  req: Request;
  access?: Promise<Access>;
}

/** The request being served, reachable from any service without passing the user around. */
export const requestContext = new AsyncLocalStorage<Store>();

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    requestContext.run({ req }, () => next());
  }
}

/**
 * Who may see and do what with which servers. Services call it without arguments: it reads the
 * signed-in user of the current request. Background jobs (no request user) are unrestricted.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Access of the current request's user or API key, loaded once per request; null outside such a request. */
  current(): Promise<Access> | null {
    const store = requestContext.getStore();
    // A billing system / script signed in with an API key (set by ApiKeyGuard)
    const key = (store?.req as { apiKey?: { scopes: string[]; customerId: string | null } } | undefined)?.apiKey;
    if (store && key) {
      store.access ??= Promise.resolve(buildKeyAccess(key));
      return store.access;
    }
    const user = store?.req.user as { sub: string; orgId?: string; orgRole?: string; isSuperAdmin?: boolean } | undefined;
    if (!store || !user?.orgId) return null;
    store.access ??= this.load(user.sub, user.orgId, user.orgRole ?? 'VIEWER', !!user.isSuperAdmin);
    return store.access;
  }

  async load(userId: string, orgId: string, role: string, isSuperAdmin: boolean): Promise<Access> {
    if (role === 'CUSTOMER' && !isSuperAdmin) {
      const m = await this.prisma.organizationMember.findFirst({
        where: { userId, organizationId: orgId, isActive: true },
        select: { customer: { select: { id: true, permissions: true, isActive: true, organizationId: true } } },
      });
      const customer = m?.customer && m.customer.organizationId === orgId ? m.customer : null;
      return buildAccess({ role, isSuperAdmin, policies: [], customer });
    }
    const policies =
      role === 'MEMBER' || role === 'VIEWER'
        ? await this.prisma.accessPolicy.findMany({
            // Their own limits plus those of every group they are in
            where: { organizationId: orgId, OR: [{ userId }, { group: { organizationId: orgId, members: { some: { userId } } } }] },
            select: { scopeType: true, scopeValues: true, actions: true },
          })
        : [];
    return buildAccess({ role, isSuperAdmin, policies });
  }

  /** Filter to AND into server queries; {} when the user may see every server. */
  async assetWhere(): Promise<Prisma.AssetWhereInput> {
    const access = await this.current();
    return access && !access.unrestricted && access.where ? access.where : {};
  }

  /** For organization-wide changes (adding servers, imports): only users without a restricted scope. */
  async assertUnrestricted() {
    const access = await this.current();
    if (access && !access.unrestricted) throw new ForbiddenException('Your access is limited to some servers; ask an administrator to do this');
  }

  /** Throws 404 when the server is outside the user's scope (its existence is not revealed). */
  async assertVisible(asset: AssetFacts) {
    const access = await this.current();
    if (access && !access.can(asset, 'view')) throw new NotFoundException('Asset not found');
  }

  /** Throws 403 when the user may see the server but not do this to it. */
  async assertCan(asset: AssetFacts, action: AssetAction) {
    const access = await this.current();
    if (!access) return;
    if (!access.can(asset, 'view')) throw new NotFoundException('Asset not found');
    if (!access.can(asset, action)) throw new ForbiddenException(`You are not allowed to ${actionText(action)} this server`);
  }
}

const actionText = (a: AssetAction) =>
  ({ view: 'see', hardware: 'see the hardware of', power: 'change the power of', kvm: 'open the console of', manage: 'change or manage' })[a];
