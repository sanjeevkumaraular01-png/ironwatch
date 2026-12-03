import type { NextFunction, Request, Response } from 'express';

/**
 * `Cache-Control: no-store` on every response under `prefix` (e.g. "/api/v1/"), set before the
 * handler runs so a handler that needs caching (a download, the console proxy) can still override it.
 */
export function apiNoStore(prefix: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith(prefix) || req.path === prefix.slice(0, -1)) res.setHeader('Cache-Control', 'no-store');
    next();
  };
}
