import { CanActivate, ExecutionContext, Injectable, NotFoundException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from './access.service';
import type { AssetAction } from './access-rules';

const ASSET_ACTION_KEY = 'assetAction';

/**
 * Requires a permission on the server named by a route parameter, e.g.
 * `@RequireAssetAction('power', 'assetId')`. Applied by the global AssetActionGuard.
 */
export const RequireAssetAction = (action: AssetAction, param = 'id') => SetMetadata(ASSET_ACTION_KEY, { action, param });

@Injectable()
export class AssetActionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<{ action: AssetAction; param: string } | undefined>(ASSET_ACTION_KEY, [context.getHandler(), context.getClass()]);
    if (!rule) return true;
    const req = context.switchToHttp().getRequest<{ params: Record<string, string>; user?: { orgId?: string } }>();
    const id = req.params?.[rule.param];
    if (!id || !req.user?.orgId) throw new NotFoundException('Asset not found');
    const asset = await this.prisma.asset.findFirst({
      where: { id, organizationId: req.user.orgId },
      select: { id: true, customerId: true, datacenter: true, rack: true, tags: true, suspendedAt: true },
    });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.access.assertCan(asset, rule.action);
    return true;
  }
}
