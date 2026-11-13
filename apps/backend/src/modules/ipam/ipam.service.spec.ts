import { IpamService } from './ipam.service';

/** Addresses set on servers are recorded by themselves; ARP tables say what else answers on the network. */
describe('IPAM bookkeeping', () => {
  const servers = [
    { id: 's1', hostname: 'web-01', ipAddress: '163.227.190.10', ipmiAddress: '10.12.14.10' },
    { id: 's2', hostname: 'web-02', ipAddress: '163.227.190.11', ipmiAddress: null },
    { id: 's3', hostname: 'dup-a', ipAddress: '163.227.190.12', ipmiAddress: null },
    { id: 's4', hostname: 'dup-b', ipAddress: '163.227.190.12', ipmiAddress: null },
    // a BMC added by a scan carries the same address as IP and BMC address: one server, no conflict
    { id: 's5', hostname: 'Supermicro 163.227.190.20', ipAddress: '163.227.190.20', ipmiAddress: '163.227.190.20' },
  ];
  type Alloc = { id: string; address: string; assetId: string | null; auto: boolean };
  type SubnetRow = { id: string; organizationId: string; cidr: string; gateway: string | null; parentId?: string | null; allocations: Alloc[] };
  const makePrisma = (allocations: Alloc[], subnets?: SubnetRow[]) => ({
    subnet: {
      findMany: jest.fn(async () => subnets ?? [{ id: 'sub1', organizationId: 'o1', cidr: '163.227.190.0/24', gateway: '163.227.190.1', parentId: null, allocations }]),
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'new', ...data })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    asset: { findMany: jest.fn(async () => servers), findFirst: jest.fn(async () => null) },
    ipAllocation: {
      findMany: jest.fn(async () => []),
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      deleteMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.length })),
      updateMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.length })),
    },
    ipNeighbor: { upsert: jest.fn((args: unknown) => args), findMany: jest.fn(async () => []) },
    discoveryResult: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  });
  const audit = { log: jest.fn(async () => undefined) };
  const service = (prisma: ReturnType<typeof makePrisma>) => new IpamService(prisma as never, { assertUnrestricted: async () => undefined } as never, audit as never, { online: () => [], readArp: async () => null } as never);

  it('records an address set on one server, skips one two servers claim and the gateway', async () => {
    const prisma = makePrisma([]);
    // 163.227.190.12 is set on two servers (left for a person), the BMC address 10.12.14.10 is outside the block
    await expect(service(prisma).autoRecord()).resolves.toEqual({ recorded: 3, released: 0 });
    const rows = prisma.ipAllocation.createMany.mock.calls[0][0].data as Array<{ address: string; assetId: string; auto: boolean; description: string | null }>;
    expect(rows.map((r) => `${r.address}→${r.assetId}`)).toEqual(['163.227.190.10→s1', '163.227.190.11→s2', '163.227.190.20→s5']);
    expect(rows[2].description).toBe('BMC');
    expect(rows.every((r) => r.auto)).toBe(true);
    expect(prisma.ipAllocation.deleteMany).not.toHaveBeenCalled();
  });

  it('releases an automatically recorded address the server no longer has, never a hand-recorded one', async () => {
    const prisma = makePrisma([
      { id: 'a1', address: '163.227.190.10', assetId: 's1', auto: true }, // still on web-01: stays
      { id: 'a2', address: '163.227.190.11', assetId: 's2', auto: true }, // still on web-02: stays
      { id: 'a3', address: '163.227.190.50', assetId: 's1', auto: true }, // web-01 lost it: released
      { id: 'a4', address: '163.227.190.60', assetId: null, auto: true }, // its server was deleted: released
      { id: 'a5', address: '163.227.190.70', assetId: 's2', auto: false }, // typed by a person: kept
    ]);
    await expect(service(prisma).autoRecord()).resolves.toEqual({ recorded: 1, released: 2 }); // the 1 = the scan-added BMC .20
    expect((prisma.ipAllocation.createMany.mock.calls[0][0].data as Array<{ address: string }>).map((r) => r.address)).toEqual(['163.227.190.20']);
    expect(prisma.ipAllocation.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['a3', 'a4'] } } });
  });

  it('stores an ARP table once per IP+MAC pair, in chunks', async () => {
    const prisma = makePrisma([]);
    const n = await service(prisma).storeNeighbors('o1', 'switch', 'sw1', 'tor-1', [
      { address: '10.12.14.1', mac: '00:1c:73:ab:cd:ef', interface: 'Ethernet49/1', vlan: 100 },
      { address: '10.12.14.1', mac: '00:1c:73:ab:cd:ef', interface: 'Ethernet49/1', vlan: 100 },
      { address: '10.12.14.44', mac: 'ac:1f:6b:12:34:56', interface: 'Vlan100', vlan: 100 },
    ]);
    expect(n).toBe(2);
    expect(prisma.ipNeighbor.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.ipNeighbor.upsert.mock.calls[1][0]).toMatchObject({
      where: { organizationId_address_mac_source_sourceId: { organizationId: 'o1', address: '10.12.14.44', mac: 'ac:1f:6b:12:34:56', source: 'switch', sourceId: 'sw1' } },
      create: expect.objectContaining({ sourceName: 'tor-1', interface: 'Vlan100', vlan: 100 }),
    });
  });

  it('records an address in the smallest block that holds it and moves a parent record down to the child', async () => {
    // 163.227.190.0/24 is the parent; 163.227.190.0/28 (.1 - .14) is a child holding web-01 (.10) and web-02 (.11)
    const prisma = makePrisma([], [
      { id: 'parent', organizationId: 'o1', cidr: '163.227.190.0/24', gateway: '163.227.190.1', parentId: null, allocations: [{ id: 'p1', address: '163.227.190.10', assetId: 's1', auto: true }] },
      { id: 'child', organizationId: 'o1', cidr: '163.227.190.0/28', gateway: null, parentId: 'parent', allocations: [] },
    ]);
    // the parent records only .20 (the other two are inside the child) and releases its .10 record; the child records .10 and .11
    await expect(service(prisma).autoRecord()).resolves.toEqual({ recorded: 3, released: 1 });
    const calls = prisma.ipAllocation.createMany.mock.calls.map((c) => (c[0].data as Array<{ subnetId: string; address: string }>).map((r) => `${r.subnetId}:${r.address}`));
    expect(calls).toEqual([['parent:163.227.190.20'], ['child:163.227.190.10', 'child:163.227.190.11']]);
    expect(prisma.ipAllocation.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] } } });
  });

  it('places a new block under the smallest block that contains it, adopts blocks inside it and refuses a block managed twice', async () => {
    const prisma = makePrisma([], []);
    prisma.subnet.findMany.mockResolvedValue([
      { id: 'big', organizationId: 'o1', cidr: '10.12.0.0/16', gateway: null, parentId: null, allocations: [] },
      { id: 'small', organizationId: 'o1', cidr: '10.12.14.0/26', gateway: null, parentId: 'big', allocations: [] },
    ] as never);
    prisma.ipAllocation.findMany.mockResolvedValue([{ id: 'a1', address: '10.12.14.200' }, { id: 'a2', address: '10.12.20.5' }] as never);
    const svc = service(prisma);
    await svc.create('o1', { cidr: '10.12.14.0/24' }, { sub: 'u1' });
    const data = prisma.subnet.create.mock.calls[0][0].data as { parentId: string | null; scanEnabled: boolean; cidr: string };
    expect(data).toMatchObject({ cidr: '10.12.14.0/24', parentId: 'big', scanEnabled: false });
    // the /26 that hung under the /16 now hangs under the /24
    expect(prisma.subnet.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['small'] } }, data: { parentId: 'new' } });
    // the /16's record inside the /24 moved down; the one outside stayed
    expect(prisma.ipAllocation.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['a1'] } }, data: { subnetId: 'new' } });
    // a block inside the /26 goes under the /26, not under the /24
    await svc.create('o1', { cidr: '10.12.14.32/27' }, { sub: 'u1' });
    expect((prisma.subnet.create.mock.calls[1][0].data as { parentId: string }).parentId).toBe('small');
    await expect(svc.create('o1', { cidr: '10.12.0.0/16' }, { sub: 'u1' })).rejects.toThrow(/already managed/);
  });

  it('lists as unknown only what answers with no record, no device and no known network card', async () => {
    const prisma = makePrisma([]);
    prisma.subnet.findMany.mockResolvedValue([{ id: 'sub1', cidr: '163.227.190.0/24', name: 'Public', purpose: 'public', gateway: '163.227.190.1' }] as never);
    prisma.ipAllocation.findMany.mockResolvedValue([{ id: 'r1', subnetId: 'sub1', address: '163.227.190.40', status: 'RESERVED', assetId: null, customerId: null, description: 'router', auto: false, createdAt: new Date() }] as never);
    // web-01's own network card is known (macAddress), so its second address is not an unknown device
    prisma.asset.findMany.mockImplementation(async (args: { select?: Record<string, unknown> }) => (args.select?.macAddress ? [{ id: 's1', hostname: 'web-01', macAddress: '18:66:DA:00:00:01', hardwareInventory: null }] : servers) as never);
    const seen = new Date();
    prisma.ipNeighbor.findMany.mockResolvedValue([
      { address: '163.227.190.1', mac: '00:1c:73:aa:bb:cc', source: 'agent', sourceId: 'ag', sourceName: 'VPS agent', interface: 'ens192', vlan: null, lastSeenAt: seen }, // gateway
      { address: '163.227.190.10', mac: '18:66:da:00:00:01', source: 'agent', sourceId: 'ag', sourceName: 'VPS agent', interface: 'ens192', vlan: null, lastSeenAt: seen }, // on web-01
      { address: '163.227.190.40', mac: '00:1c:73:aa:bb:cd', source: 'agent', sourceId: 'ag', sourceName: 'VPS agent', interface: 'ens192', vlan: null, lastSeenAt: seen }, // recorded
      { address: '163.227.190.77', mac: '18:66:da:00:00:01', source: 'agent', sourceId: 'ag', sourceName: 'VPS agent', interface: 'ens192', vlan: null, lastSeenAt: seen }, // web-01's card, second address
      { address: '163.227.190.90', mac: 'ac:1f:6b:12:34:56', source: 'switch', sourceId: 'sw', sourceName: 'tor-1', interface: 'Ethernet5', vlan: 100, lastSeenAt: seen }, // unknown
      { address: '10.99.0.5', mac: '02:42:ac:11:00:02', source: 'agent', sourceId: 'ag', sourceName: 'VPS agent', interface: 'docker0', vlan: null, lastSeenAt: seen }, // unknown, outside every block
    ] as never);
    const rows = await service(prisma).unknownDevices('o1');
    expect(rows.map((r) => r.address)).toEqual(['10.99.0.5', '163.227.190.90']);
    expect(rows[1]).toMatchObject({ subnet: { id: 'sub1', cidr: '163.227.190.0/24' }, macs: [{ mac: 'ac:1f:6b:12:34:56', vendor: 'Supermicro' }], scan: null });
    expect(rows[0]).toMatchObject({ subnet: null, macs: [{ vendor: 'virtual (locally administered)' }] });
  });
});
