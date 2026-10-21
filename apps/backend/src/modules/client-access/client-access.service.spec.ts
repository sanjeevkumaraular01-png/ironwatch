import { ClientAccessService, tempPassword, tempUsername } from './client-access.service';

type Acc = { Id: string; UserName: string; Enabled: boolean; RoleId?: string; Password?: string };

/** Minimal Redfish account service: Dell-style fixed slots or iLO-style POST/DELETE. */
function fakeBmc(style: 'slot' | 'post', servicePath = '/AccountService', base = '/AccountService/Accounts') {
  const accounts = new Map<string, Acc>();
  if (style === 'slot') {
    for (let i = 1; i <= 16; i++) accounts.set(String(i), { Id: String(i), UserName: i === 2 ? 'root' : '', Enabled: i === 2 });
  } else {
    accounts.set('1', { Id: '1', UserName: 'Administrator', Enabled: true });
  }
  let next = 10;
  const client = {
    defaults: {},
    get: async (path: string) => {
      if (path === '/') return { data: { AccountService: { '@odata.id': `/redfish/v1${servicePath}` } } };
      if (path === servicePath) return { data: { Accounts: { '@odata.id': `/redfish/v1${base}` } } };
      if (path === base) return { data: { Members: [...accounts.keys()].map((id) => ({ '@odata.id': `/redfish/v1${base}/${id}` })) } };
      if (path === '/SessionService/Sessions') return { data: { Members: [] } };
      const acc = accounts.get(path.split('/').pop()!);
      if (!acc) throw Object.assign(new Error('404'), { isAxiosError: true, response: { status: 404 } });
      return { data: { ...acc } };
    },
    patch: async (path: string, body: Partial<Acc>) => {
      Object.assign(accounts.get(path.split('/').pop()!)!, body);
      return { data: {} };
    },
    post: async (_: string, body: Acc) => {
      const id = String(next++);
      accounts.set(id, { ...body, Id: id });
      return { data: { '@odata.id': `/redfish/v1${base}/${id}` }, headers: {} };
    },
    delete: async (path: string) => {
      accounts.delete(path.split('/').pop()!);
      return { data: {} };
    },
  };
  return { client, accounts };
}

function service(client: unknown) {
  const updates: unknown[] = [];
  const prisma = { bmcClientAccess: { update: async (q: unknown) => updates.push(q) } };
  const redfish = { openClient: async () => client };
  const svc = new ClientAccessService(prisma as never, {} as never, {} as never, redfish as never);
  return { svc, updates };
}

describe('client BMC logins', () => {
  it('makes BMC-safe user names and passwords', () => {
    for (let i = 0; i < 50; i++) {
      expect(tempUsername()).toMatch(/^iw[a-z2-9]{6}$/);
      const p = tempPassword();
      expect(p).toHaveLength(14);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p).toMatch(/^[A-Za-z2-9]+$/);
    }
  });

  it('fills a free iDRAC slot (never slot 1) and empties it again on removal', async () => {
    const { client, accounts } = fakeBmc('slot');
    const { svc, updates } = service(client);
    const made = await (svc as never as { addAccount: (c: unknown, u: string, p: string) => Promise<{ accountUri: string; method: string }> }).addAccount(client, 'iwtest01', 'Abcdefgh234567');
    expect(made).toEqual({ accountUri: '/redfish/v1/AccountService/Accounts/3', method: 'slot' });
    expect(accounts.get('3')).toMatchObject({ UserName: 'iwtest01', Enabled: true, RoleId: 'Operator' });
    expect(accounts.get('1')!.UserName).toBe('');

    const ok = await svc.remove({ id: 'a1', assetId: 's1', organizationId: 'o1', username: 'iwtest01', accountUri: made.accountUri, method: 'slot' } as never);
    expect(ok).toBe(true);
    expect(accounts.get('3')).toMatchObject({ UserName: '', Enabled: false, RoleId: 'None' });
    expect(accounts.get('3')!.Password).not.toBe('Abcdefgh234567');
    expect(accounts.get('2')).toMatchObject({ UserName: 'root', Enabled: true });
    expect(JSON.stringify(updates)).toContain('REMOVED');
  });

  it('finds the accounts where old iDRAC7/8 keep them (under the manager)', async () => {
    const { client, accounts } = fakeBmc('slot', '/Managers/iDRAC.Embedded.1/AccountService', '/Managers/iDRAC.Embedded.1/Accounts');
    const { svc } = service(client);
    const made = await (svc as never as { addAccount: (c: unknown, u: string, p: string) => Promise<{ accountUri: string; method: string }> }).addAccount(client, 'iwtest03', 'Abcdefgh234567');
    expect(made).toEqual({ accountUri: '/redfish/v1/Managers/iDRAC.Embedded.1/Accounts/3', method: 'slot' });
    expect(accounts.get('3')).toMatchObject({ UserName: 'iwtest03', Enabled: true });
  });

  it('leaves a slot alone if someone else took it since', async () => {
    const { client, accounts } = fakeBmc('slot');
    accounts.set('3', { Id: '3', UserName: 'ops-team', Enabled: true });
    const { svc } = service(client);
    await svc.remove({ id: 'a1', assetId: 's1', organizationId: 'o1', username: 'iwtest01', accountUri: '/redfish/v1/AccountService/Accounts/3', method: 'slot' } as never);
    expect(accounts.get('3')).toMatchObject({ UserName: 'ops-team', Enabled: true });
  });

  it('creates and deletes accounts on BMCs without fixed slots (iLO, OpenBMC)', async () => {
    const { client, accounts } = fakeBmc('post');
    const { svc } = service(client);
    const made = await (svc as never as { addAccount: (c: unknown, u: string, p: string) => Promise<{ accountUri: string; method: string }> }).addAccount(client, 'iwtest02', 'Abcdefgh234567');
    expect(made.method).toBe('created');
    expect([...accounts.values()].some((a) => a.UserName === 'iwtest02')).toBe(true);
    await svc.remove({ id: 'a2', assetId: 's1', organizationId: 'o1', username: 'iwtest02', accountUri: made.accountUri, method: 'created' } as never);
    expect([...accounts.values()].some((a) => a.UserName === 'iwtest02')).toBe(false);
  });

  it('records a failed removal so the sweep retries it', async () => {
    const { client } = fakeBmc('slot');
    client.patch = async () => {
      throw new Error('connect ETIMEDOUT 10.0.0.5:443');
    };
    const { svc, updates } = service(client);
    const ok = await svc.remove({ id: 'a3', assetId: 's1', organizationId: 'o1', username: '', accountUri: '/redfish/v1/AccountService/Accounts/3', method: 'slot' } as never);
    expect(ok).toBe(false);
    expect(JSON.stringify(updates)).toContain('REMOVE_FAILED');
  });
});
