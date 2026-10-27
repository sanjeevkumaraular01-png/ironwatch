import { DiscoveryService, cidrWithin } from './discovery.service';

describe('Discovery through a DC agent', () => {
  const prisma = {
    agent: { findFirst: jest.fn() },
    discoveryJob: { create: jest.fn(async ({ data }) => ({ id: 'j1', ...data })) },
  };
  const service = new DiscoveryService(prisma as never, {} as never);

  beforeEach(() => prisma.agent.findFirst.mockReset());

  it('knows when a range lies inside an agent network', () => {
    expect(cidrWithin('10.12.14.0/24', '10.12.14.0/24')).toBe(true);
    expect(cidrWithin('10.12.14.128/25', '10.12.0.0/16')).toBe(true);
    expect(cidrWithin('10.12.15.0/24', '10.12.14.0/24')).toBe(false);
    expect(cidrWithin('10.12.0.0/16', '10.12.14.0/24')).toBe(false);
  });

  it('stores the agent with the job when the range is inside its networks', async () => {
    prisma.agent.findFirst.mockResolvedValue({ id: 'a1', name: 'VPS agent', allowedNetworks: ['10.12.12.0/24', '10.12.14.0/24'] });
    const job = await service.createJob('o1', { name: 'Sec80', cidrRange: ' 10.12.14.0/24 ', agentId: 'a1' }, 'u1');
    expect(job).toMatchObject({ cidrRange: '10.12.14.0/24', options: expect.objectContaining({ agentId: 'a1' }) });
  });

  it('refuses ranges the agent may not reach, too large ranges and empty input', async () => {
    prisma.agent.findFirst.mockResolvedValue({ id: 'a1', name: 'VPS agent', allowedNetworks: ['10.12.14.0/24'] });
    await expect(service.createJob('o1', { name: 'x', cidrRange: '10.12.20.0/24', agentId: 'a1' }, 'u1')).rejects.toThrow('may only reach 10.12.14.0/24');
    await expect(service.createJob('o1', { name: 'x', cidrRange: '10.12.0.0/16', agentId: 'a1' }, 'u1')).rejects.toThrow('at most a /22');
    await expect(service.createJob('o1', { name: 'x', cidrRange: '', agentId: 'a1' }, 'u1')).rejects.toThrow('Enter the network');
  });
});

describe('Discovery imports', () => {
  const scanAt = new Date('2026-10-27T08:42:00Z');
  const makePrisma = () => ({
    discoveryJob: { findFirst: jest.fn(async () => ({ id: 'j1', _count: { results: 3 } })), findUnique: jest.fn(async () => ({ options: { agentId: 'ag1' } })) },
    discoveryResult: {
      findMany: jest.fn(async () => [
        { id: 'r1', importedAssetId: 'new1', processedAt: scanAt },
        { id: 'r2', importedAssetId: 'withLogin', processedAt: scanAt },
        { id: 'r3', importedAssetId: 'old', processedAt: scanAt },
      ]),
      findFirst: jest.fn(),
      update: jest.fn(async () => ({})),
    },
    asset: {
      findFirst: jest.fn(async ({ where }: { where: { id?: string } }) => {
        const after = new Date('2026-10-27T08:44:00Z');
        if (where.id === 'new1') return { id: 'new1', hostname: '10.12.14.73', createdAt: after, _count: { credentials: 0 }, hardwareInventory: null };
        if (where.id === 'withLogin') return { id: 'withLogin', hostname: 'gpu-07', createdAt: after, _count: { credentials: 1 }, hardwareInventory: null };
        if (where.id === 'old') return { id: 'old', hostname: 'Webyne Host', createdAt: new Date('2026-10-26T16:21:00Z'), _count: { credentials: 1 }, hardwareInventory: { assetId: 'old' } };
        return null;
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'created', ...data })),
      delete: jest.fn(async () => ({})),
    },
  });

  it('removes only servers the scan created that nobody has set up yet', async () => {
    const prisma = makePrisma();
    const assets = { remove: jest.fn(async () => ({})) };
    const service = new DiscoveryService(prisma as never, {} as never, assets as never);
    const r = await service.removeImports('j1', 'o1', 'u1');
    expect(r).toEqual({ removed: 1, kept: ['gpu-07', 'Webyne Host'] });
    expect(assets.remove).toHaveBeenCalledWith('new1', 'o1', 'u1');
  });

  it('links to a server that is already in IronWatch instead of adding it twice, and starts new ones as Unknown', async () => {
    const prisma = makePrisma();
    const service = new DiscoveryService(prisma as never, {} as never);
    prisma.discoveryResult.findFirst.mockResolvedValueOnce({ id: 'r9', jobId: 'j1', ipAddress: '10.12.14.203', detectedType: 'BMC', model: 'AMI Redfish Server', isOnline: true, importedAssetId: null });
    prisma.asset.findFirst.mockResolvedValueOnce({ id: 'old', hostname: 'Webyne Host' } as never);
    expect(await service.importResult('r9', 'o1')).toMatchObject({ assetId: 'old', alreadyExists: true });
    expect(prisma.asset.create).not.toHaveBeenCalled();

    prisma.discoveryResult.findFirst.mockResolvedValueOnce({ id: 'r10', jobId: 'j1', ipAddress: '10.12.14.131', detectedType: 'BMC', model: 'ProLiant DL380 Gen10', vendor: 'HPE', isOnline: true, importedAssetId: null });
    prisma.asset.findFirst.mockResolvedValueOnce(null);
    await service.importResult('r10', 'o1');
    expect(prisma.asset.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'UNKNOWN', ipmiAddress: '10.12.14.131', agentId: 'ag1' }) }));
  });
});
