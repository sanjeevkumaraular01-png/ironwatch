import { FirmwareProcessor } from './firmware.processor';

/** IW-AUD-004: firmware flashing uses the Redfish module's client (DC agent, address policy, pinned to the BMC). */
describe('FirmwareProcessor', () => {
  const setup = (openClient: jest.Mock) => {
    const prisma = {
      firmwareUpdate: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'fu1',
          status: 'RUNNING',
          assetId: 'a1',
          filePath: '/app/uploads/firmware/bios.bin',
          asset: { id: 'a1', organizationId: 'org-1', hostname: 'srv1', ipmiAddress: '10.12.14.190', agentId: 'agent-1' },
        }),
      },
    };
    const firmware = { setProgress: jest.fn(), markCompleted: jest.fn(), markFailed: jest.fn() };
    const config = { get: jest.fn().mockReturnValue(4000) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const proc = new FirmwareProcessor(prisma as any, { openClient } as any, firmware as any, config as any);
    return { proc, firmware };
  };

  it('opens the BMC through RedfishService with the asset organization', async () => {
    const client = {
      defaults: {} as Record<string, unknown>,
      get: jest.fn().mockResolvedValue({ data: { Actions: { '#UpdateService.SimpleUpdate': { target: '/redfish/v1/UpdateService/Actions/SimpleUpdate' } } } }),
      post: jest.fn().mockResolvedValue({ headers: {}, data: {} }),
    };
    const openClient = jest.fn().mockResolvedValue(client);
    const { proc, firmware } = setup(openClient);

    await proc.flash({ data: { updateId: 'fu1', assetId: 'a1', orgId: 'org-1' } } as never);

    expect(openClient).toHaveBeenCalledWith('a1', 'org-1', 30_000);
    expect(client.defaults.maxRedirects).toBe(0);
    expect(client.post).toHaveBeenCalledWith('/UpdateService/Actions/SimpleUpdate', expect.objectContaining({ TransferProtocol: 'HTTP' }));
    expect(firmware.markCompleted).toHaveBeenCalledWith('fu1');
  });

  it('fails the update when the address policy refuses a direct private BMC', async () => {
    const openClient = jest.fn().mockRejectedValue(new Error('10.12.14.190 is a private address. IronWatch reaches private BMC networks only through a DC agent'));
    const { proc, firmware } = setup(openClient);

    await proc.flash({ data: { updateId: 'fu1', assetId: 'a1', orgId: 'org-1' } } as never);

    expect(firmware.markFailed).toHaveBeenCalledWith('fu1', expect.stringContaining('only through a DC agent'));
    expect(firmware.markCompleted).not.toHaveBeenCalled();
  });
});
