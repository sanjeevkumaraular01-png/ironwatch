import { problem } from './sensors.service';

describe('sensor problems', () => {
  it('trusts the BMC health first', () => {
    expect(problem('CPU_TEMP', 40, 'Critical')).toBe('critical');
    expect(problem('FAN_SPEED', 9000, 'Warning')).toBe('warning');
  });

  it('flags hot air, hot CPUs and stopped fans', () => {
    expect(problem('INLET_TEMP', 24, 'OK')).toBeNull();
    expect(problem('INLET_TEMP', 33, null)).toBe('warning');
    expect(problem('INLET_TEMP', 41, 'OK')).toBe('critical');
    expect(problem('CPU_TEMP', 86, null)).toBe('warning');
    expect(problem('EXHAUST_TEMP', 72, null)).toBe('critical');
    expect(problem('FAN_SPEED', 0, null)).toBe('warning');
    expect(problem('POWER_USAGE', 900, null)).toBeNull();
  });
});
