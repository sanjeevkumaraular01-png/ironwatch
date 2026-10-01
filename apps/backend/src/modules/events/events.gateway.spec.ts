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

  it('joins the organization from the token', async () => {
    const c = makeClient(token({ sub: 'u1', orgId: 'orgA' }));
    await gateway.handleConnection(c as never);
    expect(c.join).toHaveBeenCalledWith('org:orgA');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('refuses another organization the user is not a member of', async () => {
    findFirst.mockResolvedValue(null);
    const c = makeClient(token({ sub: 'u1', orgId: 'orgA' }), 'orgB');
    await gateway.handleConnection(c as never);
    expect(c.disconnect).toHaveBeenCalled();
    expect(c.join).not.toHaveBeenCalled();
  });

  it('allows another organization for an active member', async () => {
    findFirst.mockResolvedValue({ id: 'm1' });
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
