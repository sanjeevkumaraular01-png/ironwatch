import { ForbiddenException } from '@nestjs/common';
import { MfaSetupGuard } from './mfa-setup.guard';

const ctx = (user: unknown, url: string) => ({ switchToHttp: () => ({ getRequest: () => ({ user, url, originalUrl: url }) }) }) as never;

describe('MfaSetupGuard', () => {
  const guard = new MfaSetupGuard();
  it('lets everyone through when nothing is required', () => {
    expect(guard.canActivate(ctx({ mfaSetupRequired: false }, '/api/v1/assets'))).toBe(true);
    expect(guard.canActivate(ctx(undefined, '/api/v1/assets'))).toBe(true);
  });
  it('only lets sign-in and 2-step setup through until it is set up', () => {
    const u = { mfaSetupRequired: true };
    expect(guard.canActivate(ctx(u, '/api/v1/auth/mfa/setup'))).toBe(true);
    expect(guard.canActivate(ctx(u, '/api/v1/auth/me?x=1'))).toBe(true);
    expect(() => guard.canActivate(ctx(u, '/api/v1/assets'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx(u, '/api/v1/authx'))).toThrow(ForbiddenException);
  });
});
