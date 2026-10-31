import { BadRequestException, GoneException } from '@nestjs/common';
import { ConsoleShareService, customerProgress } from './console-share.service';
import type { ConsoleProgress } from '../browser-console/browser-console.service';

const progress = (p: Partial<ConsoleProgress>): ConsoleProgress => ({ step: 'ready', message: '', hint: 'Remote Control → iKVM/HTML5', vendor: 'supermicro', vendorLabel: 'Supermicro', signedIn: false, ...p });

describe('customer wording of console progress', () => {
  it('turns the staff steps into plain words', () => {
    expect(customerProgress(null)).toEqual({ step: 'ready', message: 'Connected' });
    expect(customerProgress(progress({ step: 'signing-in', message: 'Signing in to the BMC…' })).message).toBe('Signing in to the server…');
    expect(customerProgress(progress({ step: 'opening', message: 'Opening the Supermicro console…' })).message).toBe('Opening the console…');
    expect(customerProgress(progress({ step: 'ready', message: 'Connected' })).step).toBe('ready');
  });

  it('never shows the customer credential names or staff set-up steps', () => {
    const noLogin = customerProgress(progress({ step: 'manual', message: 'IronWatch has no BMC login saved for this server (Credentials → Redfish or IPMI). Sign in on the BMC page…' }));
    expect(noLogin.step).toBe('manual');
    expect(noLogin.message).not.toMatch(/Credentials|Redfish|IPMI/);
    expect(noLogin.message).toMatch(/contact Webyne support/);
    const signedIn = customerProgress(progress({ step: 'manual', signedIn: true, message: 'Signed in, but the console viewer did not open by itself…' }));
    expect(signedIn.message).toContain('Remote Control → iKVM/HTML5');
  });
});

describe('ConsoleShareService: which console a customer gets', () => {
  const asset = { id: 'a1', hostname: 'sm-1', ipmiAddress: '10.12.14.96', ipAddress: null, vendor: 'Supermicro', assetType: 'BMC', suspendedAt: null };
  let creds: { id: string; type: string; username: string | null; port: number | null }[];
  let browsers: number;
  let shareRow: Record<string, unknown>;
  const kvm = { endShare: jest.fn(), createSession: jest.fn() };
  const browser = {
    status: () => ({ browsers, free: browsers, minutes: 30 }),
    openForShare: jest.fn().mockResolvedValue({ wsPath: '/kvm/ws?sessionId=s1&token=t1', progress: progress({ step: 'signing-in', message: 'Signing in to the BMC…' }) }),
    progressForShare: jest.fn(),
    endForShare: jest.fn(async () => undefined),
  };
  const prisma = {
    consoleShare: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'sh1', ...data })),
      findUnique: jest.fn(async () => shareRow),
      updateMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
    },
    eventLog: { create: jest.fn(async () => ({})) },
    bmcClientAccess: { findMany: jest.fn(async () => []) },
  };
  const clientAccess = { create: jest.fn(), remove: jest.fn(async () => true) };
  const service = new ConsoleShareService(
    prisma as never,
    { findOne: jest.fn(async () => asset) } as never,
    { findByAsset: jest.fn(async () => creds), decryptPassword: jest.fn(async () => 'pw') } as never,
    kvm as never,
    browser as never,
    clientAccess as never,
  );
  const token = 'abcdefghijklmnopqrstuvwx';

  beforeEach(() => {
    jest.clearAllMocks();
    browser.endForShare.mockResolvedValue(undefined);
    browsers = 4;
    shareRow = { id: 'sh1', assetId: 'a1', organizationId: 'o1', status: 'PENDING', minutes: 5, openBy: new Date(Date.now() + 60_000), endsAt: null, asset: { hostname: 'sm-1', vendor: 'Supermicro', assetType: 'BMC', suspendedAt: null } };
  });

  it('refuses a link when no BMC login is saved, telling staff what to save', async () => {
    creds = [];
    await expect(service.create('a1', 'o1', 'u1', 'https://iw')).rejects.toMatchObject({ response: { code: 'CONSOLE_NOT_READY' } });
    await expect(service.create('a1', 'o1', 'u1', 'https://iw')).rejects.toThrow(/Redfish or IPMI/);
  });

  it('refuses a link for a BMC without VNC when IronWatch has no console browsers', async () => {
    creds = [{ id: 'c1', type: 'REDFISH', username: 'ADMIN', port: null }];
    browsers = 0;
    await expect(service.create('a1', 'o1', 'u1', 'https://iw')).rejects.toThrow(BadRequestException);
    await expect(service.create('a1', 'o1', 'u1', 'https://iw')).rejects.toThrow(/CONSOLE_BROWSERS/);
  });

  it('creates a link for a Supermicro with a saved Redfish login and opens it in a console browser', async () => {
    creds = [{ id: 'c1', type: 'REDFISH', username: 'ADMIN', port: null }];
    const link = await service.create('a1', 'o1', 'u1', 'https://iw');
    expect(link.url).toMatch(/^https:\/\/iw\/c\/[A-Za-z0-9_-]{32}$/);

    const opened = await service.connect(token, '1.2.3.4');
    expect(opened.mode).toBe('browser');
    expect(opened.compat).toBe(false);
    expect(opened.progress).toEqual({ step: 'signing-in', message: 'Signing in to the server…' });
    expect(browser.openForShare).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'a1', orgId: 'o1', shareId: 'sh1', endsAt: expect.any(Date) }));
    expect(kvm.createSession).not.toHaveBeenCalled();
    // The clock started with the first open
    expect(prisma.consoleShare.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE' }) }));
  });

  it('keeps IronWatch’s own VNC console when the VNC password is saved', async () => {
    creds = [{ id: 'v1', type: 'VNC', username: null, port: 5901 }, { id: 'c1', type: 'REDFISH', username: 'root', port: null }];
    shareRow = { ...shareRow, asset: { hostname: 'r740', vendor: 'Dell', assetType: 'IDRAC', suspendedAt: null } };
    kvm.createSession.mockResolvedValue({ id: 's2', token: 't2' });
    const opened = await service.connect(token);
    expect(opened.mode).toBe('vnc');
    expect(opened.compat).toBe(true);
    expect(kvm.createSession).toHaveBeenCalledWith('a1', 'o1', 'share:sh1', expect.objectContaining({ port: 5901, vncPassword: 'pw', shareId: 'sh1' }));
    expect(browser.openForShare).not.toHaveBeenCalled();
  });

  it('reports the browser’s progress in customer words and frees the browser when the link ends', async () => {
    creds = [{ id: 'c1', type: 'REDFISH', username: 'ADMIN', port: null }];
    shareRow = { ...shareRow, status: 'ACTIVE', endsAt: new Date(Date.now() + 60_000) };
    browser.progressForShare.mockReturnValue(progress({ step: 'manual', signedIn: false, message: 'The BMC did not accept the saved login (Credentials → Redfish / IPMI)…' }));
    const p = await service.progress(token);
    expect(p).toEqual({ step: 'manual', message: 'The console could not sign in to this server by itself. Please contact Webyne support.' });

    shareRow = { ...shareRow, status: 'ENDED', endedReason: 'The console time is up' };
    await expect(service.progress(token)).rejects.toThrow(GoneException);
    await service.revoke('a1', 'sh1', 'o1').catch(() => undefined);
  });

  it('gives the customer a temporary BMC login only while the console is open, and removes it with the link', async () => {
    creds = [{ id: 'c1', type: 'REDFISH', username: 'ADMIN', port: null }];
    await expect(service.login(token)).rejects.toThrow(BadRequestException); // PENDING: not started yet
    shareRow = { ...shareRow, status: 'ACTIVE', endsAt: new Date(Date.now() + 60_000) };
    clientAccess.create.mockResolvedValue({ username: 'iwk3m9qz', password: 'Abc123defGHJ45', expiresAt: new Date(), minutes: 5 });
    const made = await service.login(token);
    expect(made.username).toBe('iwk3m9qz');
    expect(made.password).toBe('Abc123defGHJ45');
    expect(clientAccess.create).toHaveBeenCalledWith('a1', 'o1', 'share:sh1');

    clientAccess.create.mockRejectedValue(new Error('Add a Redfish credential with an administrator BMC account first'));
    await expect(service.login(token)).rejects.toThrow(/contact Webyne support/);

    prisma.bmcClientAccess.findMany.mockResolvedValueOnce([{ id: 'ca1', username: 'iwk3m9qz' }] as never);
    prisma.consoleShare.findFirst = jest.fn(async () => ({ id: 'sh1' })) as never;
    await service.revoke('a1', 'sh1', 'o1');
    expect(clientAccess.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 'ca1' }));
  });

  it('ending a link closes its VNC sessions and its console browser', async () => {
    prisma.consoleShare.findFirst = jest.fn(async () => ({ id: 'sh1' })) as never;
    await service.revoke('a1', 'sh1', 'o1');
    expect(kvm.endShare).toHaveBeenCalledWith('sh1', 'Ended by an administrator');
    expect(browser.endForShare).toHaveBeenCalledWith('sh1');
  });
});
