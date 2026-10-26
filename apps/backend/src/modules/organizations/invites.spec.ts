import { jest } from '@jest/globals';

const argon2Mock = { hash: jest.fn(async (p: string) => `hashed:${p}`), verify: jest.fn() };
jest.unstable_mockModule('argon2', () => ({ ...argon2Mock, default: argon2Mock }));

const { InvitesService } = await import('./invites.service');
const { OrganizationsService } = await import('./organizations.service');
const { createHash } = await import('crypto');

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('Inviting people', () => {
  const owner = { sub: 'owner-1', isSuperAdmin: true, username: 'pooja' };

  function setup(existingUser: { id: string } | null) {
    const prisma: any = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => (where.email ? existingUser : null)),
        create: jest.fn(async () => ({ id: 'new-user' })),
        update: jest.fn(async () => ({ email: 'sanjeeb.kumar@webyne.com' })),
        findFirst: jest.fn(),
      },
      organizationMember: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({ id: 'm1', ...data, user: { id: data.userId } })),
      },
      organization: { findUnique: jest.fn(async () => ({ name: 'Webyne' })) },
    };
    const config = { get: (k: string) => (k === 'app.url' ? 'https://iw.webyne.com' : '0'.repeat(64)) };
    const sendEmail = jest.fn(async () => true);
    const invites = new InvitesService(prisma, config as any, { emailConfigured: true, sendEmail } as any, { log: jest.fn() } as any);
    const orgs = new OrganizationsService(prisma, config as any, invites);
    return { prisma, orgs, invites, sendEmail };
  }

  it('creates an account without a password for a new email and returns a one-time link', async () => {
    const { prisma, orgs, sendEmail } = setup(null);
    const res: any = await orgs.inviteMember('org-1', { email: 'Sanjeeb.Kumar@webyne.com', role: 'MEMBER' as any }, owner);
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'sanjeeb.kumar@webyne.com', username: 'sanjeeb.kumar', passwordHash: null }) }));
    expect(res.invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Only the hash of the link is stored
    const stored = prisma.user.update.mock.calls[0][0].data.passwordResetToken;
    expect(stored).toBe(createHash('sha256').update(res.invite.token).digest('hex'));
    expect(res.invite.emailed).toBe(true);
    expect((sendEmail.mock.calls[0] as any)[2]).toContain(`https://iw.webyne.com/invite/${res.invite.token}`);
  });

  it('just adds someone who already has an account', async () => {
    const { prisma, orgs } = setup({ id: 'u-existing' });
    const res: any = await orgs.inviteMember('org-1', { email: 'ops@webyne.com', role: 'VIEWER' as any }, owner);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(res.invite).toBeNull();
    expect(res.userId).toBe('u-existing');
  });

  it('lets the invited person choose a password once', async () => {
    const { prisma, invites } = setup(null);
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'new-user', email: 'sanjeeb.kumar@webyne.com', memberships: [{ organization: { id: 'org-1', name: 'Webyne' } }] });
    await invites.accept('a'.repeat(43), { password: 'Rack42Server!', firstName: 'Sanjeeb' });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ passwordHash: 'hashed:Rack42Server!', passwordResetToken: null, firstName: 'Sanjeeb' }) }));
    // The same link a second time finds nobody
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(invites.accept('a'.repeat(43), { password: 'Rack42Server!' })).rejects.toThrow('not valid any more');
  });

  it('refuses malformed links without asking the database', async () => {
    const { prisma, invites } = setup(null);
    await expect(invites.describe('../../etc')).rejects.toThrow('not valid');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
});
