import { VirtualMediaService } from './virtual-media.service';

/** IW-AUD-004: virtual media uses the Redfish module's client (DC agent, address policy, pinned to the BMC). */
describe('VirtualMediaService BMC client', () => {
  const setup = (opts: { creds: Array<{ type: string }>; openClient?: jest.Mock }) => {
    const prisma = {
      virtualMediaLibrary: { findFirst: jest.fn().mockResolvedValue({ id: 'm1', name: 'ubuntu', filePath: '/app/uploads/virtual-media/u.iso' }) },
      virtualMediaMount: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'mnt1' }),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'mnt1', ...data, media: { id: 'm1', fileSize: BigInt(1) } })),
      },
      asset: { findFirst: jest.fn().mockResolvedValue({ hostname: 'srv1', ipmiAddress: '10.12.14.190', ipAddress: null }) },
    };
    const assets = { findOne: jest.fn().mockResolvedValue({ id: 'a1' }) };
    const credentials = { findByAsset: jest.fn().mockResolvedValue(opts.creds) };
    const config = { get: jest.fn().mockReturnValue(4000) };
    const openClient = opts.openClient ?? jest.fn();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc = new VirtualMediaService(prisma as any, assets as any, credentials as any, config as any, { openClient } as any);
    return { svc, prisma, openClient };
  };

  it('inserts the image through RedfishService.openClient for the organization', async () => {
    const client = {
      get: jest.fn().mockImplementation((p: string) =>
        Promise.resolve({
          data:
            p === '/Managers'
              ? { Members: [{ '@odata.id': '/redfish/v1/Managers/1' }] }
              : p === '/Managers/1'
                ? { VirtualMedia: { '@odata.id': '/redfish/v1/Managers/1/VirtualMedia' } }
                : p === '/Managers/1/VirtualMedia'
                  ? { Members: [{ '@odata.id': '/redfish/v1/Managers/1/VirtualMedia/CD' }] }
                  : { MediaTypes: ['CD', 'DVD'] },
        }),
      ),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const { svc, openClient } = setup({ creds: [{ type: 'REDFISH' }], openClient: jest.fn().mockResolvedValue(client) });

    await svc.mountMedia('m1', 'a1', 'org-1');

    expect(openClient).toHaveBeenCalledWith('a1', 'org-1', 20_000);
    expect(client.post).toHaveBeenCalledWith('/Managers/1/VirtualMedia/CD/Actions/VirtualMedia.InsertMedia', expect.objectContaining({ Inserted: true }));
  });

  it('only tracks the mount when the server has no Redfish login', async () => {
    const { svc, openClient } = setup({ creds: [{ type: 'IPMI' }] });
    const res = await svc.mountMedia('m1', 'a1', 'org-1');
    expect(openClient).not.toHaveBeenCalled();
    expect(res.status).toBe('MOUNTED');
  });

  it('marks the mount as failed when the address policy refuses the BMC', async () => {
    const { svc, prisma } = setup({ creds: [{ type: 'REDFISH' }], openClient: jest.fn().mockRejectedValue(new Error('private address: only through a DC agent')) });
    await expect(svc.mountMedia('m1', 'a1', 'org-1')).rejects.toThrow(/DC agent/);
    expect(prisma.virtualMediaMount.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'ERROR' }) }));
  });
});
