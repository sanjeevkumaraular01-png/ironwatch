import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../modules/audit/audit.service';

export const AUDIT_BMC_KEY = 'audit:bmc';

export interface AuditBmcOptions {
  /** Audit action name, e.g. BMC_POWER, KVM_SESSION_OPEN */
  action: string;
  /** Route parameter holding the server (asset) id; omit for non-server resources */
  assetParam?: string;
  /** Resource name when not a server (e.g. 'dc-agent') and the route param with its id */
  resource?: string;
  idParam?: string;
  /** Body fields worth recording (never secrets) */
  bodyFields?: string[];
}

/** Records the operation in the audit log with its outcome, duration and network path. */
export const AuditBmc = (options: AuditBmcOptions) => SetMetadata(AUDIT_BMC_KEY, options);

type AuthedRequest = Request & { user?: { sub?: string; orgId?: string } };

@Injectable()
export class BmcAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const opts = this.reflector.get<AuditBmcOptions | undefined>(AUDIT_BMC_KEY, context.getHandler());
    if (!opts || context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const started = Date.now();
    const params = (req.params ?? {}) as Record<string, string>;
    const resourceId = opts.assetParam ? params[opts.assetParam] : opts.idParam ? params[opts.idParam] : undefined;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const detail = Object.fromEntries((opts.bodyFields ?? []).filter((f) => body[f] !== undefined).map((f) => [f, body[f]]));

    const record = (status: 'success' | 'failure', error?: unknown, result?: unknown) => {
      void (async () => {
        let path: string | undefined;
        let target: string | undefined;
        if (opts.assetParam && resourceId) {
          const asset = await this.prisma.asset
            .findUnique({ where: { id: resourceId }, select: { hostname: true, agent: { select: { name: true } } } })
            .catch(() => null);
          target = asset?.hostname ?? undefined;
          path = asset?.agent ? `via DC agent "${asset.agent.name}"` : 'direct';
        }
        const message = error instanceof Error ? error.message : undefined;
        const source = (result as { source?: string } | undefined)?.source;
        await this.audit.log({
          userId: req.user?.sub,
          orgId: req.user?.orgId,
          action: opts.action,
          resource: opts.resource ?? (opts.assetParam ? 'asset' : 'unknown'),
          resourceId: resourceId ?? (result as { id?: string } | undefined)?.id, // e.g. the agent just created
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']?.slice(0, 250),
          status,
          metadata: {
            ...detail,
            ...(target && { server: target }),
            ...(path && { path }),
            ...(source && { protocol: source }),
            ...(message && { error: message.slice(0, 500) }),
            durationMs: Date.now() - started,
          },
        });
      })();
    };

    return next.handle().pipe(
      tap({
        next: (result) => record((result as { success?: boolean } | null)?.success === false ? 'failure' : 'success', undefined, result),
        error: (err) => record('failure', err),
      }),
    );
  }
}
