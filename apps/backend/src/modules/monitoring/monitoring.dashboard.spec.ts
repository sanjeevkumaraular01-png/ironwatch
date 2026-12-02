import { normalizePowerState, summarizeAsset, systemWatts } from './monitoring.dashboard';

describe('systemWatts: one wattage per server from what the BMC lists', () => {
  it('takes the single Redfish PowerControl figure', () => {
    expect(systemWatts([{ name: 'Server Power Control', value: 412 }])).toBe(412);
  });

  it('prefers a total-like sensor over the PSU inputs so the power is not counted twice', () => {
    expect(systemWatts([
      { name: 'PS1 Input Power', value: 210 },
      { name: 'PS2 Input Power', value: 205 },
      { name: 'Total Power', value: 415 },
    ])).toBe(415);
    expect(systemWatts([{ name: 'PSU1_PIN', value: 180 }, { name: 'Sys Pwr Consumption', value: 350 }])).toBe(350);
  });

  it('adds the supplies when there is no total', () => {
    expect(systemWatts([{ name: 'PS1 Input Power', value: 210 }, { name: 'PS2 Input Power', value: 205 }])).toBe(415);
  });

  it('otherwise takes the largest reading, and ignores a 0 W meter the BMC does not have', () => {
    expect(systemWatts([{ name: 'Pwr Consumption', value: 0 }, { name: 'CPU Power', value: 95 }, { name: 'Memory Power', value: 40 }])).toBe(95);
    expect(systemWatts([{ name: 'Power', value: 0 }])).toBeNull();
    expect(systemWatts([])).toBeNull();
  });
});

describe('summarizeAsset', () => {
  const t0 = new Date('2026-12-03T10:00:00Z');
  const t1 = new Date('2026-12-03T10:05:00Z');

  it('uses the newest reading of each sensor and flags what the BMC or the common limits flag', () => {
    const s = summarizeAsset([
      { metricType: 'INLET_TEMP', name: 'Inlet Temp', value: 33, status: 'OK', timestamp: t1 },
      { metricType: 'INLET_TEMP', name: 'Inlet Temp', value: 25, status: 'OK', timestamp: t0 },
      { metricType: 'CPU_TEMP', name: 'CPU1 Temp', value: 60, status: 'OK', timestamp: t1 },
      { metricType: 'CPU_TEMP', name: 'CPU2 Temp', value: 64, status: 'OK', timestamp: t1 },
      { metricType: 'FAN_SPEED', name: 'Fan1', value: 7000, status: 'OK', timestamp: t1 },
      { metricType: 'POWER_USAGE', name: 'Server Power Control', value: 388.4, status: null, timestamp: t1 },
    ]);
    expect(s).toEqual({
      powerWatts: 388,
      inletTempC: 33,
      cpuTempC: 64,
      fans: { total: 1, stopped: 0 },
      problem: 'warning',
      cpu: null,
      memory: null,
      lastReadingAt: t1,
    });
  });

  it('falls back to an ambient sensor for the inlet, and a BMC-flagged sensor is critical', () => {
    const s = summarizeAsset([
      { metricType: 'AMBIENT_TEMP', name: 'Ambient', value: 27, status: 'OK', timestamp: t1 },
      { metricType: 'FAN_SPEED', name: 'Fan3', value: 2000, status: 'Critical', timestamp: t1 },
    ]);
    expect(s.inletTempC).toBe(27);
    expect(s.fans).toEqual({ total: 1, stopped: 1 });
    expect(s.problem).toBe('critical');
  });

  it('a server with no readings has nothing, not zeros', () => {
    expect(summarizeAsset([])).toEqual({ powerWatts: null, inletTempC: null, cpuTempC: null, fans: null, problem: null, cpu: null, memory: null, lastReadingAt: null });
  });
});

describe('normalizePowerState', () => {
  it('maps the three protocols onto ON / OFF', () => {
    expect(normalizePowerState('On')).toBe('ON');
    expect(normalizePowerState('on')).toBe('ON');
    expect(normalizePowerState('poweredOn')).toBe('ON');
    expect(normalizePowerState('Off')).toBe('OFF');
    expect(normalizePowerState('poweredOff')).toBe('OFF');
    expect(normalizePowerState('standby')).toBe('STANDBY');
    expect(normalizePowerState(null)).toBeNull();
  });
});
