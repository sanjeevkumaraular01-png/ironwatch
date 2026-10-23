import { UnauthorizedException } from '@nestjs/common';
import { escapeFilter, LdapService } from './ldap.service';

describe('LDAP', () => {
  it('escapes search filter values', () => {
    expect(escapeFilter('alice')).toBe('alice');
    expect(escapeFilter('*')).toBe(String.raw`\2a`);
    expect(escapeFilter(')(uid=*')).toBe(String.raw`\29\28uid=\2a`);
    expect(escapeFilter(String.raw`a\b`)).toBe(String.raw`a\5cb`);
  });

  it('refuses an empty password before contacting the directory', async () => {
    const svc = new LdapService({ get: (k: string, d?: unknown) => (k === 'ldap.enabled' ? true : d) } as never);
    await expect(svc.authenticate('alice', '')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
