import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiKeysService, AuthenticatedKey } from './api-keys.service';

const KEY_SCOPE = 'apiKeyScope';

/** The scope an integration route needs, e.g. `@RequireScope('power')`. */
export const RequireScope = (scope: string) => SetMetadata(KEY_SCOPE, scope);

/** The API key that signed the request. */
export const ApiKeyAuth = createParamDecorator((_d: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<{ apiKey: AuthenticatedKey }>().apiKey);

/**
 * Signs integration requests in with `X-API-Key: iwk_...` (or `Authorization: Bearer iwk_...`). Never accepts a
 * user's JWT, so a stolen browser session cannot reach these routes and a key cannot reach the console's.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { apiKey?: AuthenticatedKey; user?: unknown }>();
    const header = req.headers['x-api-key'];
    const bearer = /^Bearer\s+(iwk_\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const key = await this.keys.authenticate((Array.isArray(header) ? header[0] : header) ?? bearer, req.ip);
    req.user = undefined;
    req.apiKey = key;
    const scope = this.reflector.getAllAndOverride<string | undefined>(KEY_SCOPE, [ctx.getHandler(), ctx.getClass()]);
    if (scope && !key.scopes.includes(scope)) throw new ForbiddenException(`This API key does not have the "${scope}" permission`);
    return true;
  }
}
