import { IpmiController } from './ipmi.controller';
import { BmcReadCache } from './bmc-read-cache';

describe('IpmiController power commands', () => {
  const emitToUser = jest.fn();
  const ipmi = { powerAction: jest.fn() };
  const controller = new IpmiController(ipmi as never, new BmcReadCache(), { emitToUser } as never);

  beforeEach(() => {
    jest.useFakeTimers();
    emitToUser.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('returns the BMC answer when it comes quickly', async () => {
    ipmi.powerAction.mockResolvedValue({ success: true, message: 'Chassis Power Control: Up/On' });
    await expect(controller.powerAction('a1', 'o1', 'power_on', 'u1')).resolves.toEqual({ success: true, message: 'Chassis Power Control: Up/On' });
    expect(emitToUser).not.toHaveBeenCalled();
  });

  it('answers "sent" for a slow BMC and tells the person the result later', async () => {
    let finish!: (v: unknown) => void;
    ipmi.powerAction.mockReturnValue(new Promise((r) => (finish = r)));
    const answer = controller.powerAction('a1', 'o1', 'power_cycle', 'u1');
    await jest.advanceTimersByTimeAsync(6_000);
    await expect(answer).resolves.toMatchObject({ success: true, pending: true });
    finish({ success: true, message: 'done' });
    await jest.advanceTimersByTimeAsync(0);
    expect(emitToUser).toHaveBeenCalledWith('u1', 'bmc:power', { assetId: 'a1', action: 'power_cycle', success: true, message: 'done' });
  });

  it('reports a slow failure to the person', async () => {
    let fail!: (e: Error) => void;
    ipmi.powerAction.mockReturnValue(new Promise((_, r) => (fail = r)));
    const answer = controller.powerAction('a1', 'o1', 'power_off', 'u1');
    await jest.advanceTimersByTimeAsync(6_000);
    await answer;
    fail(new Error('BMC refused the login'));
    await jest.advanceTimersByTimeAsync(0);
    expect(emitToUser).toHaveBeenCalledWith('u1', 'bmc:power', expect.objectContaining({ success: false, message: 'BMC refused the login' }));
  });
});
