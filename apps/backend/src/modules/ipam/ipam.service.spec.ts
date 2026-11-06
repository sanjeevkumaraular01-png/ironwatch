import { IpamService } from './ipam.service';

/** Addresses set on servers are recorded by themselves; ARP tables say what else answers on the network. */
describe('IPAM bookkeeping', () => {
  const servers = [
    { id: 's1', hostname: 'web-01', ipAddress: '163.227.190.10', ipmiAddress: '10.12.14.10' },
    { id: 's2', hostname: 'web-02', ipAddress: '163.227.190.11', ipmiAddress: null },
    { id: 's3', hostname: 'dup-a', ipAddress: '163.227.190.12', ipmiAddress: null },
    { id: 's4', hostname: 'dup-b', ipAddress: '163.227.190.12', ipmiAddress: null },
  ];
  const makePrisma = (allocations: Array<{ id: string; address: string; assetId: string | null; auto: boolean }>) => ({
    subnet: { findMany: jest.fn(async () => [{ id: 'sub1', organizationId: 'o1', cidr: '163.227.190.0/24', gateway: '163.227.190.1', allocations }]) },
    asset: { findMany: jest.fn(async () => servers) },
    ipAllocation: {
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      deleteMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => ({ count: where.id.in.length })),
    },
    ipNeighbor: { upsert: jest.fn((args: unknown) => args), findMany: jest.fn(async () => []) },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  });
  const service = (prisma: ReturnType<typeof makePrisma>) => new IpamService(prisma as never, {} as never, {} as never, { online: () => [], readArp: async () => null } as never);

  it('records an address set on one server, skips one two servers claim and the gateway', async () => {
    const prisma = makePrisma([]);
    // 163.227.190.12 is set on two servers (left for a person), the BMC address 10.12.14.10 is outside the block
    await expect(service(prisma).autoRecord()).resolves.toEqual({ recorded: 2, released: 0 });
    const rows = prisma.ipAllocation.createMany.mock.calls[0][0].data as Array<{ address: string; assetId: string; auto: boolean; description: string | null }>;
    expect(rows.map((r) => `${r.address}→${r.assetId}`)).toEqual(['163.227.190.10→s1', '163.227.190.11→s2']);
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
    await expect(service(prisma).autoRecord()).resolves.toEqual({ recorded: 0, released: 2 });
    expect(prisma.ipAllocation.createMany).not.toHaveBeenCalled();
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
});
