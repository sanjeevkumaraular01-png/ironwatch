import { NotFoundException } from '@nestjs/common';
import { KvmController, maySeeSession, publicView } from './kvm.controller';
import type { KvmService, KvmSession } from './kvm.service';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

const session = (over: Partial<KvmSession> = {}): KvmSession => ({
  id: 's1',
  assetId: 'a1',
  orgId: 'org-a',
  userId: 'admin-1',
  host: '10.0.0.5',
  port: 5900,
  agentId: null,
  protocol: 'vnc',
  token: 'secret-token',
  status: 'ACTIVE',
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
  vncPassword: 'vnc-pass',
  ...over,
});

const user = (over: Partial<JwtPayload> = {}): JwtPayload => ({ sub: 'viewer-1', email: 'v@x', username: 'v', isSuperAdmin: false, orgId: 'org-a', orgRole: 'VIEWER', ...over });

function controller(sessions: KvmSession[]) {
  const svc = {
    getSessions: jest.fn(async (orgId: string) => sessions.filter((s) => s.orgId === orgId)),
    getSession: jest.fn((id: string) => {
      const s = sessions.find((x) => x.id === id);
      if (!s) throw new NotFoundException('KVM session not found');
      return s;
    }),
    terminateSession: jest.fn(async () => ({ success: true })),
  };
  return { ctrl: new KvmController(svc as unknown as KvmService), svc };
}

describe('KVM sessions: no one but the opener gets a session token (IW-AUD-003)', () => {
  it('publicView drops the token, the VNC password and the BMC address', () => {
    const v = publicView(session()) as Record<string, unknown>;
    expect(v.token).toBeUndefined();
    expect(v.vncPassword).toBeUndefined();
    expect(v.host).toBeUndefined();
    expect(v.port).toBeUndefined();
    expect(v.id).toBe('s1');
  });

  it('a viewer sees only their own sessions in the list, without tokens', async () => {
    const { ctrl } = controller([session(), session({ id: 's2', userId: 'viewer-1' }), session({ id: 's3', userId: 'share:x' })]);
    const list = await ctrl.getSessions('org-a', user());
    expect(list.map((s) => s.id)).toEqual(['s2']);
    expect(JSON.stringify(list)).not.toContain('secret-token');
  });

  it('an owner or admin sees every session of the organization, still without tokens', async () => {
    const { ctrl } = controller([session(), session({ id: 's2', userId: 'viewer-1' }), session({ id: 's3', userId: 'share:x' })]);
    const list = await ctrl.getSessions('org-a', user({ sub: 'admin-2', orgRole: 'ADMIN' }));
    expect(list.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(JSON.stringify(list)).not.toContain('secret-token');
  });

  it('detail of someone else\'s session is 404 for a member, and of another organization for an admin', () => {
    const { ctrl } = controller([session(), session({ id: 'other-org', orgId: 'org-b' })]);
    expect(() => ctrl.getSession('s1', user({ orgRole: 'MEMBER' }))).toThrow(NotFoundException);
    expect(() => ctrl.getSession('other-org', user({ sub: 'admin-2', orgRole: 'ADMIN' }))).toThrow(NotFoundException);
    expect(() => ctrl.getSession('missing', user())).toThrow(NotFoundException);
    expect((ctrl.getSession('s1', user({ sub: 'admin-1', orgRole: 'MEMBER' })) as Record<string, unknown>).token).toBeUndefined();
  });

  it('a member cannot end a colleague\'s console; the opener and an admin can', async () => {
    const { ctrl, svc } = controller([session()]);
    expect(() => ctrl.terminateSession('s1', user({ sub: 'member-9', orgRole: 'MEMBER' }))).toThrow(NotFoundException);
    expect(svc.terminateSession).not.toHaveBeenCalled();
    await ctrl.terminateSession('s1', user({ sub: 'admin-1', orgRole: 'MEMBER' }));
    await ctrl.terminateSession('s1', user({ sub: 'boss', orgRole: 'OWNER' }));
    expect(svc.terminateSession).toHaveBeenCalledTimes(2);
  });

  it('super admins may see sessions of any organization', () => {
    expect(maySeeSession(session({ orgId: 'org-b' }), user({ isSuperAdmin: true, orgId: 'org-a' }))).toBe(true);
  });
});
