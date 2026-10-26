import { BmcReadCache } from './bmc-read-cache';

describe('BmcReadCache', () => {
  const emit = jest.fn();
  let cache: BmcReadCache;
  let now: number;

  beforeEach(() => {
    emit.mockReset();
    cache = new BmcReadCache({ emitToOrg: emit } as never);
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('waits for the first read, then answers from memory while fresh', async () => {
    const fetch = jest.fn().mockResolvedValue(['s1']);
    expect(await cache.read('o', 'a', 'sensors', fetch)).toEqual(['s1']);
    now += 10_000;
    expect(await cache.read('o', 'a', 'sensors', fetch)).toEqual(['s1']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('answers an old reading at once and refreshes it in the background', async () => {
    const fetch = jest.fn().mockResolvedValueOnce(['old']).mockResolvedValueOnce(['new']);
    await cache.read('o', 'a', 'sensors', fetch);
    now += 60_000;
    expect(await cache.read('o', 'a', 'sensors', fetch)).toEqual(['old']);
    await new Promise((r) => setImmediate(r));
    expect(emit).toHaveBeenCalledWith('o', 'bmc:refreshed', { assetId: 'a', kind: 'sensors' });
    expect(await cache.read('o', 'a', 'sensors', fetch)).toEqual(['new']);
  });

  it('runs one read at a time however many ask', async () => {
    let resolve!: (v: unknown) => void;
    const fetch = jest.fn(() => new Promise((r) => (resolve = r)));
    const p1 = cache.read('o', 'a', 'status', fetch);
    const p2 = cache.read('o', 'a', 'status', fetch);
    resolve({ powerState: 'on' });
    expect(await p1).toEqual(await p2);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reads live when asked, and forgets a server after a power action', async () => {
    const fetch = jest.fn().mockResolvedValue({ powerState: 'on' });
    await cache.read('o', 'a', 'status', fetch);
    await cache.read('o', 'a', 'status', fetch, { fresh: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    cache.forget('o', 'a');
    await cache.read('o', 'a', 'status', fetch);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('does not keep a failed first read', async () => {
    const fetch = jest.fn().mockRejectedValueOnce(new Error('BMC unreachable')).mockResolvedValueOnce(['ok']);
    await expect(cache.read('o', 'a', 'sensors', fetch)).rejects.toThrow('BMC unreachable');
    expect(await cache.read('o', 'a', 'sensors', fetch)).toEqual(['ok']);
  });
});
