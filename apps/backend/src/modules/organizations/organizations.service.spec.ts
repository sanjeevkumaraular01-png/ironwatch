import { BadRequestException } from '@nestjs/common';
import { FEATURE_DEFAULTS, OrganizationsService } from './organizations.service';

function setup(storedSettings: Record<string, unknown> = {}) {
  const prisma = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({ settings: storedSettings }),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'org-1', name: 'Org', settings: data.settings })),
    },
  };
  const config = { get: jest.fn().mockReturnValue('0'.repeat(64)) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svc = new OrganizationsService(prisma as any, config as any, {} as any);
  return { prisma, svc };
}

describe('OrganizationsService features', () => {
  it('hides Virtual Media, VMware and Proxmox by default and shows the rest', async () => {
    const { svc } = setup();
    const org = await svc.update('org-1', { name: 'Org' });
    expect(org.features).toEqual(FEATURE_DEFAULTS);
    expect(org.features).toMatchObject({ virtualMedia: false, vmware: false, proxmox: false, kvm: true });
  });

  it('switches one module on without touching the others', async () => {
    const { prisma, svc } = setup({ features: { proxmox: true } });
    const org = await svc.update('org-1', { features: { vmware: true } });
    expect(prisma.organization.update.mock.calls[0][0].data.settings.features).toEqual({ proxmox: true, vmware: true });
    expect(org.features).toMatchObject({ vmware: true, proxmox: true, virtualMedia: false });
  });

  it('rejects unknown modules and non-boolean values', async () => {
    const { svc } = setup();
    await expect(svc.update('org-1', { features: { teleport: true } })).rejects.toThrow(BadRequestException);
    await expect(svc.update('org-1', { features: { vmware: 'yes' } })).rejects.toThrow(BadRequestException);
  });
});
