import { OnboardingService } from './onboarding.service';

describe('OnboardingService', () => {
  const make = () => {
    const prisma = {
      asset: {
        findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
          if (where.id === 'sw1') return { id: 'sw1', assetType: 'SWITCH', hostname: 'core-sw1' };
          if (where.id === 'srv') return { id: 'srv', assetType: 'SERVER', hostname: 'gpu-07' };
          if (where.ipmiAddress === '10.12.14.203') return { hostname: 'Webyne Host' };
          return null;
        }),
        update: jest.fn(async () => ({})),
        delete: jest.fn(async () => ({})),
      },
      assetConnection: { create: jest.fn(async () => ({})) },
      customer: { findFirst: jest.fn() },
      agent: { findFirst: jest.fn() },
    };
    const assets = { create: jest.fn(async () => ({ id: 'new1' })) };
    const credentials = { create: jest.fn(async () => ({ id: 'c1' })) };
    const svc = new OnboardingService(prisma as never, { assertUnrestricted: jest.fn(), assertVisible: jest.fn() } as never, assets as never, credentials as never, {} as never);
    return { prisma, assets, credentials, svc };
  };

  it('adds the device, its BMC login and its switch port together', async () => {
    const { svc, assets, credentials, prisma } = make();
    await svc.onboard('o1', 'u1', {
      name: 'gpu-07', type: 'SERVER' as never, datacenter: 'Sec80', rack: 'R2R3', rackUnit: '34', inventoryStatus: 'IN_USE',
      ipAddress: '103.118.182.128', gateway: '103.118.182.1', bmcAddress: '10.12.14.96', bmcType: 'REDFISH', bmcUsername: 'admin', bmcPassword: 'x', switchId: 'sw1', switchPort: 'Ethernet12/1',
    });
    expect(assets.create).toHaveBeenCalledWith('o1', expect.objectContaining({ hostname: 'gpu-07', ipmiAddress: '10.12.14.96', rack: 'R2R3', rackUnit: '34' }), 'u1');
    expect(prisma.asset.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ inventoryStatus: 'IN_USE', metadata: { network: { gateway: '103.118.182.1' } } }) }));
    expect(credentials.create).toHaveBeenCalledWith('new1', expect.objectContaining({ type: 'REDFISH', username: 'admin', port: 443 }));
    expect(prisma.assetConnection.create).toHaveBeenCalledWith({ data: expect.objectContaining({ assetId: 'new1', kind: 'SWITCH', targetId: 'sw1', port: 'Ethernet12/1' }) });
  });

  it('a device named by its private IP is saved with that IP as its BMC address', async () => {
    const { svc, assets } = make();
    await svc.onboard('o1', 'u1', { name: ' 10.12.14.153 ', type: 'BLADE_CHASSIS' as never });
    expect(assets.create).toHaveBeenCalledWith('o1', expect.objectContaining({ hostname: '10.12.14.153', ipmiAddress: '10.12.14.153', ipAddress: undefined }), 'u1');
  });

  it('removes the half-added device when a later step fails', async () => {
    const { svc, credentials, prisma } = make();
    credentials.create.mockRejectedValueOnce(new Error('encryption failed'));
    await expect(svc.onboard('o1', 'u1', { name: 'x', type: 'SERVER' as never, bmcAddress: '10.12.14.97', bmcPassword: 'p' })).rejects.toThrow('encryption failed');
    expect(prisma.asset.delete).toHaveBeenCalledWith({ where: { id: 'new1' } });
  });

  it('refuses a BMC that is already in IronWatch, and a "switch" that is not one, before saving anything', async () => {
    const { svc, assets } = make();
    await expect(svc.onboard('o1', 'u1', { name: 'x', type: 'SERVER' as never, bmcAddress: '10.12.14.203' })).rejects.toThrow('already in IronWatch as Webyne Host');
    // A device named by its BMC IP, with the BMC field left empty, is that BMC
    await expect(svc.onboard('o1', 'u1', { name: '10.12.14.203', type: 'SERVER' as never })).rejects.toThrow('already in IronWatch as Webyne Host');
    await expect(svc.onboard('o1', 'u1', { name: 'x', type: 'SERVER' as never, switchId: 'srv', switchPort: '1' })).rejects.toThrow('gpu-07 is not a switch');
    expect(assets.create).not.toHaveBeenCalled();
  });
});
