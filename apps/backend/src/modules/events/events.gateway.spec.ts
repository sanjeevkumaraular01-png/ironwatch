import jwt from 'jsonwebtoken';
import { EventsGateway } from './events.gateway';

const SECRET = 'test-secret-for-gateway-spec-0123456789';
const token = (claims: Record<string, unknown>) => jwt.sign(claims, SECRET, { issuer: 'nexusbmc', audience: 'nexusbmc-users' });

function makeClient(tok: string | undefined, orgId?: string) {
  return {
    id: 'sock1',
    handshake: { auth: { token: tok }, query: orgId ? { orgId } : {}, headers: {} },
    data: {} as Record<string, unknown>,
    join: jest.fn(),
    disconnect: jest.fn(),
  };
}

describe('EventsGateway', () => {
  const findFirst = jest.fn();
  const gateway = new EventsGateway({ get: () => SECRET } as never, { organizationMember: { findFirst } } as never);

  beforeEach(() => findFirst.mockReset());

  it('rejects connections without a valid token', async () => {
    const c = makeClient('not-a-jwt');
    await gateway.handleConnection(c as never);
    expect(c.disconnect).toHaveBeenCalled();
    expect(c.join).not.toHaveBeenCalled();
  });

  it('joins the organization from the token, and a room for the person', async () => {
    findFirst.mockResolvedValue({ role: 'ADMIN' });
    const c = makeClient(token({ sub: 'u1', orgId: 'orgA' }));
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('org:orgA');
    expect(c.join).toHaveBeenCalledWith('user:u1');
  });

  it('keeps customers out of organization-wide events', async () => {
    findFirst.mockResolvedValue({ role: 'CUSTOMER' });
    const c = makeClient(token({ sub: 'c1', orgId: 'orgA' }));
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('user:c1');
    expect(c.join).not.toHaveBeenCalledWith('org:orgA');
  });

  it('refuses another organization the user is not a member of', async () => {
    findFirst.mockResolvedValue(null);
    const c = makeClient(token({ sub: 'u1', orgId: 'orgA' }), 'orgB');
    await gateway.handleConnection(c as never);
    expect(c.disconnect).toHaveBeenCalled();
    expect(c.join).not.toHaveBeenCalled();
  });

  it('allows another organization for an active member', async () => {
    findFirst.mockResolvedValue({ role: 'MEMBER' });
    const c = makeClient(token({ sub: 'u1', orgId: 'orgA' }), 'orgB');
    await gateway.handleConnection(c as never);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', organizationId: 'orgB', isActive: true } }));
    expect(c.join).toHaveBeenCalledWith('org:orgB');
  });

  it('allows super admins into any organization', async () => {
    const c = makeClient(token({ sub: 'admin', orgId: 'orgA', isSuperAdmin: true }), 'orgZ');
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('org:orgZ');
  });
});

describe('EventsGateway: the web UI signs in with its session cookie (IW-AUD-008)', () => {
  const findFirst = jest.fn().mockResolvedValue({ role: 'ADMIN' });
  const config = { get: (key: string) => (key === 'app.corsOrigin' ? 'https://ironwatch.webyne.com' : SECRET) };
  const gateway = new EventsGateway(config as never, { organizationMember: { findFirst } } as never);
  const cookieClient = (origin: string | undefined, host = 'ironwatch.webyne.com') => ({
    id: 'sock2',
    handshake: {
      auth: {},
      query: { orgId: 'orgA' },
      headers: { cookie: `theme=dark; access_token=${token({ sub: 'u1', orgId: 'orgA' })}`, host, ...(origin ? { origin } : {}) },
    },
    data: {} as Record<string, unknown>,
    join: jest.fn(),
    disconnect: jest.fn(),
  });

  it('accepts the cookie from the IronWatch origin', async () => {
    const c = cookieClient('https://ironwatch.webyne.com');
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('org:orgA');
    expect(c.disconnect).not.toHaveBeenCalled();
  });

  it('refuses the cookie from the BMC console subdomain or with no origin (cross-site WebSocket hijacking)', async () => {
    for (const origin of ['https://console.ironwatch.webyne.com', undefined]) {
      const c = cookieClient(origin);
      await gateway.handleConnection(c as never);
      expect(c.disconnect).toHaveBeenCalled();
      expect(c.join).not.toHaveBeenCalled();
    }
  });

  it('accepts the page on the same host as the socket (development, other hostnames)', async () => {
    const c = cookieClient('http://localhost:3000', 'localhost:3000');
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('org:orgA');
  });
});
