import { ForbiddenException } from '@nestjs/common';
import { assertCookieRequestFromApp, hasBearer, isWebClient } from './web-client';
import { cookieValue } from '../../modules/events/events.gateway';

describe('web client rules', () => {
  it('recognises the app header and Bearer tokens', () => {
    expect(isWebClient({ headers: { 'x-requested-with': 'IronWatch' } } as never)).toBe(true);
    expect(isWebClient({ headers: { 'x-requested-with': 'XMLHttpRequest' } } as never)).toBe(false);
    expect(hasBearer({ headers: { authorization: 'Bearer x.y.z' } } as never)).toBe(true);
    expect(hasBearer({ headers: { authorization: 'Basic abc' } } as never)).toBe(false);
  });

  it('lets reads through and refuses cookie changes without the header', () => {
    expect(() => assertCookieRequestFromApp({ method: 'GET', headers: {} } as never)).not.toThrow();
    expect(() => assertCookieRequestFromApp({ method: 'post', headers: {} } as never)).toThrow(ForbiddenException);
    expect(() => assertCookieRequestFromApp({ method: 'PUT', headers: { 'x-requested-with': 'IronWatch' } } as never)).not.toThrow();
  });

  it('reads one cookie from a Cookie header', () => {
    expect(cookieValue('a=1; access_token=abc%3D; b=2', 'access_token')).toBe('abc=');
    expect(cookieValue('xaccess_token=nope', 'access_token')).toBeUndefined();
    expect(cookieValue(undefined, 'access_token')).toBeUndefined();
  });
});
