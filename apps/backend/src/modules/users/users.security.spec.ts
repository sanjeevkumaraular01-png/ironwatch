import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UsersService } from './users.service';

function setup(actorRole: string) {
  const prisma = {
    user: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'new', ...data })),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    organizationMember: { findFirst: jest.fn().mockResolvedValue({ role: actorRole }), deleteMany: jest.fn() },
    customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
  };
  return { prisma, svc: new UsersService(prisma as never) };
}

const admin = { sub: 'me', orgId: 'orgA', isSuperAdmin: false };
const base = { email: 'new@x.io', username: 'newbie', password: 'Strongpass123' };

describe('user management security', () => {
  it('refuses super admin accounts from an org admin', async () => {
    const { svc, prisma } = setup('ADMIN');
    await expect(svc.create({ ...base, isSuperAdmin: true }, admin)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('lets only owners create admins', async () => {
    const { svc } = setup('ADMIN');
    await expect(svc.create({ ...base, role: 'ADMIN' as never }, admin)).rejects.toBeInstanceOf(ForbiddenException);
    const owner = setup('OWNER');
    await expect(owner.svc.create({ ...base, role: 'ADMIN' as never }, admin)).resolves.toBeTruthy();
  });

  it('puts new people in the creating admin\'s organization, never as super admin', async () => {
    const { svc, prisma } = setup('ADMIN');
    await svc.create({ ...base, role: 'VIEWER' as never }, admin);
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data.isSuperAdmin).toBe(false);
    expect(data.memberships.create).toMatchObject({ organizationId: 'orgA', role: 'VIEWER' });
  });

  it('lists only the people of the caller\'s organization', async () => {
    const { svc, prisma } = setup('ADMIN');
    await svc.findAll({ skip: 0, limit: 10 } as never, admin);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ memberships: { some: { organizationId: 'orgA' } } });
  });

  it('hides people of other organizations and protects super admins', async () => {
    const { svc, prisma } = setup('ADMIN');
    prisma.user.findUnique.mockResolvedValue({ id: 'x', isSuperAdmin: false, memberships: [{ organizationId: 'orgB', role: 'MEMBER' }] });
    await expect(svc.findOneFor('x', admin)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.update('x', { firstName: 'Y' }, admin)).rejects.toBeInstanceOf(NotFoundException);
    prisma.user.findUnique.mockResolvedValue({ id: 'sa', isSuperAdmin: true, memberships: [{ organizationId: 'orgA', role: 'MEMBER' }] });
    await expect(svc.update('sa', { firstName: 'Y' }, admin)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('only removes someone from this organization when they also belong elsewhere', async () => {
    const { svc, prisma } = setup('ADMIN');
    prisma.user.findUnique.mockResolvedValue({ id: 'x', isSuperAdmin: false, memberships: [{ organizationId: 'orgA', role: 'MEMBER' }, { organizationId: 'orgB', role: 'OWNER' }] });
    await expect(svc.remove('x', admin)).resolves.toEqual({ message: 'User removed from this organization' });
    expect(prisma.user.delete).not.toHaveBeenCalled();
    // and their password cannot be reset by this organization's admin
    await expect(svc.update('x', { password: 'Anotherpass123' }, admin)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
