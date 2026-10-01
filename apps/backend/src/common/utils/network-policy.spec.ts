import { assertDirectBmcAllowed, isPrivateAddress, privateBmcRequiresAgent } from './network-policy';

describe('network policy', () => {
  afterEach(() => {
    delete process.env.PRIVATE_BMC_REQUIRES_AGENT;
  });

  it.each([
    ['10.10.1.50', true],
    ['172.16.0.1', true],
    ['172.31.255.254', true],
    ['172.32.0.1', false],
    ['192.168.1.5', true],
    ['100.64.0.9', true],
    ['127.0.0.1', true],
    ['169.254.1.1', true],
    ['103.99.38.33', false],
    ['8.8.8.8', false],
    ['::1', true],
    ['fd00::5', true],
    ['::ffff:10.0.0.1', true],
    ['2001:4860::8888', false],
  ])('%s private=%s', (ip, expected) => {
    expect(isPrivateAddress(ip)).toBe(expected);
  });

  it('is on by default in production and can be switched off explicitly', () => {
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      expect(privateBmcRequiresAgent()).toBe(true);
      process.env.PRIVATE_BMC_REQUIRES_AGENT = 'false';
      expect(privateBmcRequiresAgent()).toBe(false);
    } finally {
      process.env.NODE_ENV = env;
    }
  });

  it('refuses direct private targets and allows public ones', async () => {
    process.env.PRIVATE_BMC_REQUIRES_AGENT = 'true';
    await expect(assertDirectBmcAllowed('10.10.1.50')).rejects.toThrow(/DC agent/);
    await expect(assertDirectBmcAllowed('localhost')).rejects.toThrow(/private address/); // names are resolved
    await expect(assertDirectBmcAllowed('103.99.38.33')).resolves.toBeUndefined();
  });
});
