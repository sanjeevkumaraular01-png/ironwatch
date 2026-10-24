import { BmcBreaker, BmcUnreachableError } from './bmc-breaker';

describe('BMC circuit breaker', () => {
  let t = 0;
  const breaker = () => new BmcBreaker(2, 120_000, () => t);
  beforeEach(() => (t = 1_000_000));

  it('opens after two unreachable errors and answers at once with the last error', () => {
    const b = breaker();
    b.failure('k', 'DC agent "VPS": 10.12.14.203:443 connection timed out');
    expect(() => b.assertClosed('k', 'BMC 10.12.14.203')).not.toThrow();
    b.failure('k', 'DC agent "VPS": 10.12.14.203:443 connection timed out');
    expect(() => b.assertClosed('k', 'BMC 10.12.14.203')).toThrow(BmcUnreachableError);
    expect(() => b.assertClosed('k', 'BMC 10.12.14.203')).toThrow(/connection timed out.*again in 120 s/);
  });

  it('lets one request through after the pause and closes on success', () => {
    const b = breaker();
    b.failure('k', 'ECONNREFUSED');
    b.failure('k', 'ECONNREFUSED');
    t += 121_000;
    expect(() => b.assertClosed('k', 'BMC')).not.toThrow();
    b.success('k');
    expect(b.isOpen('k')).toBe(false);
  });

  it('ignores errors from a BMC that answered (wrong password, HTTP 500)', () => {
    const b = breaker();
    b.failure('k', 'HTTP 401 Unauthorized');
    b.failure('k', 'HTTP 500 internal error');
    expect(b.isOpen('k')).toBe(false);
  });
});
