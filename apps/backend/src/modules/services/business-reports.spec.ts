import { monthly } from './business-reports';

describe('order value per month', () => {
  it('spreads longer billing cycles over months and ignores one-time charges', () => {
    expect(monthly(12000, 'yearly')).toBe(1000);
    expect(monthly(9000, 'quarterly')).toBe(3000);
    expect(monthly(5000, 'monthly')).toBe(5000);
    expect(monthly(5000, 'one-time')).toBe(0);
    expect(monthly(null, 'monthly')).toBe(0);
  });
});
