import { amps, layout, position } from './rack-layout';

describe('rack layout', () => {
  it('reads U positions and spans', () => {
    expect(position({ rackUnit: '18', heightU: null })).toEqual({ bottom: 18, units: 1 });
    expect(position({ rackUnit: 'U18', heightU: 2 })).toEqual({ bottom: 18, units: 2 });
    expect(position({ rackUnit: '25-20', heightU: null })).toEqual({ bottom: 20, units: 6 });
    expect(position({ rackUnit: '', heightU: 2 })).toBeNull();
    expect(position({ rackUnit: '0', heightU: 1 })).toBeNull();
  });

  it('places servers, flags overlaps and servers that stick out, and counts used space', () => {
    const r = layout(
      [
        { id: 'a', rackUnit: '1-2', heightU: null },
        { id: 'b', rackUnit: '2', heightU: 1 },
        { id: 'c', rackUnit: '41', heightU: 4 },
        { id: 'd', rackUnit: null, heightU: 2 },
      ],
      42,
    );
    expect(r.placed.map((p) => [p.item.id, p.conflict])).toEqual([
      ['c', true],
      ['b', true],
      ['a', true],
    ]);
    expect(r.unplaced.map((u) => u.id)).toEqual(['d']);
    expect(r.usedU).toBe(6); // U1, U2, U41, U42 + 2U unplaced
  });

  it('converts watts to amps at 230 V', () => {
    expect(amps(2300)).toBe(10);
    expect(amps(0)).toBe(0);
  });
});
