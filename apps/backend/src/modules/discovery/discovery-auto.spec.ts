import { DiscoveryService } from './discovery.service';

/** Managed IP blocks are scanned by themselves through their DC agent, and what is new lands in the inventory. */
describe('Automatic scans of managed IP blocks', () => {
  const agent = { id: 'a1', name: 'Yotta NM1', allowedNetworks: ['10.12.12.0/24', '10.12.14.0/24'] };
  const block = { id: 'sub1', organizationId: 'o1', cidr: '10.12.14.0/24', scanEnabled: true, scanEveryHours: 6, autoImport: true, lastScanAt: null as Date | null, lastScanJobId: null };

  const makePrisma = (subnet = block, running: { id: string; lastRunAt: Date | null; createdAt: Date } | null = null) => {
    const jobs = new Map<string, Record<string, unknown>>();
    let n = 0;
    return {
      subnet: {
        findMany: jest.fn(async () => [subnet]),
        findFirst: jest.fn(async () => subnet),
        findUnique: jest.fn(async () => subnet),
        update: jest.fn(async () => ({})),
      },
      agent: { findMany: jest.fn(async () => [agent]), findFirst: jest.fn(async () => agent) },
      organizationMember: { findFirst: jest.fn(async () => ({ userId: 'admin1' })) },
      discoveryJob: {
        findFirst: jest.fn(async ({ where }: { where: { subnetId?: string; id?: string } }) => (where.subnetId ? running : where.id ? { ...jobs.get(where.id), _count: { results: 0 } } : null)),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => jobs.get(where.id) ?? null),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const job = { id: `j${++n}`, ...data };
          jobs.set(job.id, job);
          return job;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          jobs.set(where.id, { ...jobs.get(where.id), ...data });
          return jobs.get(where.id);
        }),
      },
      discoveryResult: { findMany: jest.fn(async () => []), findFirst: jest.fn(), update: jest.fn(async () => ({})) },
      asset: { findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'new1', ...data })) },
    };
  };
  const queue = { add: jest.fn(async () => ({ id: 'q1' })) };
  const tunnel = { isOnline: jest.fn(() => true) };
  const notifications = { notifyOrganization: jest.fn(async () => 1) };
  const make = (prisma: ReturnType<typeof makePrisma>) => new DiscoveryService(prisma as never, queue as never, undefined, tunnel as never, notifications as never);

  beforeEach(() => {
    queue.add.mockClear();
    tunnel.isOnline.mockReset().mockReturnValue(true);
    notifications.notifyOrganization.mockClear();
  });

  it('scans a due private block through the agent whose networks hold it, and remembers when', async () => {
    const prisma = makePrisma();
    await expect(make(prisma).scanDueSubnets()).resolves.toEqual({ started: 1 });
    expect(prisma.discoveryJob.create).toHaveBeenCalledTimes(1);
    const data = prisma.discoveryJob.create.mock.calls[0][0].data as { name: string; cidrRange: string; subnetId: string; options: { agentId?: string } };
    expect(data).toMatchObject({ name: 'Auto scan 10.12.14.0/24', cidrRange: '10.12.14.0/24', subnetId: 'sub1', options: expect.objectContaining({ agentId: 'a1' }) });
    expect(queue.add).toHaveBeenCalledWith('scan', expect.objectContaining({ cidrRange: '10.12.14.0/24', agentId: 'a1' }), expect.anything());
    expect(prisma.subnet.update).toHaveBeenCalledWith({ where: { id: 'sub1' }, data: expect.objectContaining({ lastScanJobId: 'j1' }) });
  });

  it('waits when the block was scanned recently, a scan is still running, or the agent is offline', async () => {
    const recent = makePrisma({ ...block, lastScanAt: new Date(Date.now() - 3_600_000) });
    await expect(make(recent).scanDueSubnets()).resolves.toEqual({ started: 0 });
    expect(recent.discoveryJob.create).not.toHaveBeenCalled();

    const busy = makePrisma(block, { id: 'old', lastRunAt: new Date(Date.now() - 600_000), createdAt: new Date() });
    await expect(make(busy).scanDueSubnets()).resolves.toEqual({ started: 0 });
    await expect(make(busy).scanSubnetNow('sub1', 'o1')).rejects.toThrow('still running');

    // A scan stuck for longer than two hours is forgotten and the block is scanned again
    const stuck = makePrisma(block, { id: 'old', lastRunAt: new Date(Date.now() - 3 * 3_600_000), createdAt: new Date() });
    await expect(make(stuck).scanDueSubnets()).resolves.toEqual({ started: 1 });
    expect(stuck.discoveryJob.update).toHaveBeenCalledWith({ where: { id: 'old' }, data: expect.objectContaining({ status: 'FAILED' }) });

    tunnel.isOnline.mockReturnValue(false);
    const offline = makePrisma();
    await expect(make(offline).scanDueSubnets()).resolves.toEqual({ started: 0 });
    await expect(make(offline).scanSubnetNow('sub1', 'o1')).rejects.toThrow('"Yotta NM1" for 10.12.14.0/24 is offline');
  });

  it('scans a block larger than a /22 as the agent networks inside it', async () => {
    const prisma = makePrisma({ ...block, cidr: '10.12.0.0/16' });
    await expect(make(prisma).scanSubnetNow('sub1', 'o1')).resolves.toMatchObject({ started: 2 });
    const names = prisma.discoveryJob.create.mock.calls.map((c) => (c[0].data as { name: string }).name);
    expect(names).toEqual(['Auto scan 10.12.12.0/24 (of 10.12.0.0/16)', 'Auto scan 10.12.14.0/24 (of 10.12.0.0/16)']);
  });

  it('after the scan, adds what is new to the inventory as discovered, links what exists, and tells people once', async () => {
    const prisma = makePrisma();
    const service = make(prisma);
    await service.scanDueSubnets();
    prisma.discoveryResult.findMany.mockResolvedValue([
      { id: 'r1', ipAddress: '10.12.14.21', detectedType: 'IDRAC', vendor: 'Dell', model: 'iDRAC9', rawData: { family: 'iDRAC', confidence: 'high', evidence: ['Redfish service root identifies itself as Dell iDRAC9'] } },
      { id: 'r2', ipAddress: '10.12.14.44', detectedType: 'BMC', vendor: null, model: null, rawData: { family: 'IPMI BMC', confidence: 'medium' } },
      // Answers on HTTPS only: stays in the results as unknown, is not made a server
      { id: 'r3', ipAddress: '10.12.14.200', detectedType: 'UNKNOWN', vendor: null, model: null, rawData: { family: null, confidence: 'low', evidence: ['answers on HTTPS'] } },
    ]);
    prisma.discoveryResult.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, jobId: 'j1', ipAddress: where.id === 'r1' ? '10.12.14.21' : '10.12.14.44', hostname: null, detectedType: where.id === 'r1' ? 'IDRAC' : 'BMC', vendor: where.id === 'r1' ? 'Dell' : null, model: where.id === 'r1' ? 'iDRAC9' : null, importedAssetId: null, rawData: where.id === 'r1' ? { family: 'iDRAC', confidence: 'high', evidence: ['Redfish service root identifies itself as Dell iDRAC9'] } : { family: 'IPMI BMC', confidence: 'medium' } }));
    // 10.12.14.44 is already a server in IronWatch
    prisma.asset.findFirst.mockImplementation(async ({ where }: { where: { OR: Array<{ ipmiAddress?: string }> } }) => (where.OR[0].ipmiAddress === '10.12.14.44' ? { id: 'existing', hostname: '10.12.14.44' } : null));

    await service.markJobComplete('j1', { discovered: 2, failed: 0, skipped: 252 });

    expect(prisma.asset.create).toHaveBeenCalledTimes(1);
    expect(prisma.asset.create.mock.calls[0][0].data).toMatchObject({
      hostname: 'iDRAC 10.12.14.21',
      ipmiAddress: '10.12.14.21',
      assetType: 'IDRAC',
      vendor: 'Dell',
      agentId: 'a1',
      status: 'UNKNOWN',
      tags: ['discovered'],
      notes: 'Found by network scan (high confidence): Redfish service root identifies itself as Dell iDRAC9',
    });
    expect(notifications.notifyOrganization).toHaveBeenCalledTimes(1);
    const notice = notifications.notifyOrganization.mock.calls[0][1] as { title: string; message: string };
    expect(notice.title).toBe('1 new device found in 10.12.14.0/24');
    expect(notice.message).toContain('10.12.14.21 · iDRAC (Dell iDRAC9) · high confidence');
    expect(notice.message).toContain('1 more host answered without identifying themselves');
    expect(prisma.discoveryResult.findFirst).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'r3' }) }));
  });
});
