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
