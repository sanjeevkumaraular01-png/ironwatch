import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';

/**
 * The IronWatch web UI marks every API call with `X-Requested-With: IronWatch`. A page on another
 * origin cannot add that header without a CORS preflight, which only the IronWatch origin passes,
 * so a form or script on the BMC console subdomain (same site, so it gets the SameSite cookies)
 * cannot make a cookie-authenticated change (IW-AUD-017).
 */
export const WEB_CLIENT_HEADER = 'X-Requested-With';
export const WEB_CLIENT_VALUE = 'IronWatch';

export const isWebClient = (req: Pick<Request, 'headers'>): boolean => req.headers['x-requested-with'] === WEB_CLIENT_VALUE;

export const hasBearer = (req: Pick<Request, 'headers'>): boolean => /^Bearer\s+\S/i.test(String(req.headers.authorization ?? ''));

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** A request that authenticates with the session cookie and changes something must come from the web UI. */
export function assertCookieRequestFromApp(req: Pick<Request, 'headers' | 'method'>): void {
  if (SAFE_METHODS.has(String(req.method).toUpperCase())) return;
  if (isWebClient(req)) return;
  throw new ForbiddenException({
    message: 'This request did not come from the IronWatch app (missing X-Requested-With header). Reload the page and try again.',
    code: 'CSRF_HEADER_MISSING',
  });
}
