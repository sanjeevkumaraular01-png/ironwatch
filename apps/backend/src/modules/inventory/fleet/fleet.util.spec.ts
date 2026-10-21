import ExcelJS from 'exceljs';
import { cpuGeneration, emptyInventory, normalizeNic, normalizeVolume, type HwInventory } from '../inventory.normalizer';
import { AssetLike, compareVersions, filterRows, firmwareGaps, fleetTotals, forecast, memoryHeadroom, rackUtilization, toFleetRow, unitsOf, versionParts, warrantyBucket } from './fleet.util';
import { buildReport, toCsv, toPdf, toXlsx } from './fleet.reports';
import { parseDay } from '../../assets/import/asset-import.util';

const NOW = new Date('2026-10-05T00:00:00Z');

const asset = (over: Partial<AssetLike> = {}): AssetLike => ({
  id: 'a1', hostname: 'gpu-node-07', ipAddress: '10.12.14.40', ipmiAddress: '10.12.14.4', vendor: 'HPE', model: 'DL380 Gen12',
  serialNumber: 'SN1', assetType: 'ILO', status: 'ONLINE', datacenter: 'WDC-80', rack: 'B-14', rackUnit: '18-19', heightU: null,
  assetTag: 'WEB-1', purchaseDate: new Date('2024-03-15'), warrantyExpiry: new Date('2026-11-01'), biosVersion: null, tags: [], ...over,
});

const inventory = (): HwInventory => ({
  ...emptyInventory(),
  system: { health: 'OK', state: 'Enabled', manufacturer: 'HPE', model: 'DL380', sku: null, serialNumber: 'SN1', uuid: null, assetTag: null, hostName: null, biosVersion: 'U58', powerState: 'On', processorCount: 2, processorModel: null, totalMemoryGiB: 128 },
  processors: [1, 2].map((i) => ({ id: String(i), socket: `Proc ${i}`, manufacturer: 'Intel(R) Corporation', model: 'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz', cores: 32, threads: 64, maxSpeedMHz: 3200, generation: '3rd Gen Xeon Scalable (Ice Lake)', health: 'OK', state: 'Enabled' })),
  memory: [
    ...[1, 2, 3, 4].map((i) => ({ id: `d${i}`, slot: `DIMM ${i}`, populated: true, sizeGiB: 32, type: 'DDR4', moduleType: 'RDIMM', speedMTs: 3200, manufacturer: 'Samsung', partNumber: 'M393', serialNumber: `S${i}`, rankCount: 2, ecc: null, health: i === 4 ? 'Warning' : 'OK', state: 'Enabled' })),
    ...[5, 6].map((i) => ({ id: `d${i}`, slot: `DIMM ${i}`, populated: false, sizeGiB: null, type: null, moduleType: null, speedMTs: null, manufacturer: null, partNumber: null, serialNumber: null, rankCount: null, ecc: null, health: null, state: 'Absent' })),
  ],
  drives: [
    { id: '0', name: 'Drive 0', model: 'NVMe X', manufacturer: 'Samsung', capacityGB: 3840, mediaType: 'SSD', protocol: 'NVMe', serialNumber: 'N0', firmware: null, lifeLeftPercent: 99, health: 'OK', state: 'Enabled' },
    { id: '1', name: 'Drive 1', model: 'HDD X', manufacturer: 'Seagate', capacityGB: 8000, mediaType: 'HDD', protocol: 'SAS', serialNumber: 'H1', firmware: null, lifeLeftPercent: null, health: 'OK', state: 'Enabled' },
  ],
  volumes: [{ id: 'v1', name: 'Boot', raidType: 'RAID1', capacityGB: 3840, driveIds: ['0'], controller: 'MR416', health: 'OK', state: 'Enabled' }],
});

describe('inventory normalizer additions', () => {
  it.each([
    ['Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz', '3rd Gen Xeon Scalable (Ice Lake)'],
    ['Intel(R) Xeon(R) Platinum 8480+', '4th Gen Xeon Scalable (Sapphire Rapids)'],
    ['Intel(R) Xeon(R) Silver 4214R', '2nd Gen Xeon Scalable (Cascade Lake)'],
    ['Intel(R) Xeon(R) 6530P', 'Xeon 6 (Granite Rapids)'],
    ['AMD EPYC 7763 64-Core Processor', '3rd Gen AMD EPYC (Milan)'],
    ['AMD EPYC 9654 96-Core Processor', '4th Gen AMD EPYC (Genoa)'],
    ['Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz', 'Xeon E5 v4 (Broadwell)'],
    ['Some Unknown CPU', null],
  ])('%s -> %s', (model, gen) => expect(cpuGeneration(model)).toBe(gen));

  it('reads RAID volumes and VLANs', () => {
    const v = normalizeVolume({ Id: '1', Name: 'Boot', VolumeType: 'Mirrored', CapacityBytes: 480e9, Links: { Drives: [{ '@odata.id': '/redfish/v1/Systems/1/Storage/RAID/Drives/Disk.Bay.0' }] } }, 'PERC');
    expect(v).toMatchObject({ raidType: 'RAID1', capacityGB: 480, driveIds: ['Disk.Bay.0'], controller: 'PERC' });
    expect(normalizeNic({ Id: '1', VLAN: { VLANEnable: true, VLANId: 120 } }).vlanIds).toEqual([120]);
    expect(normalizeNic({ Id: '1' }).vlanIds).toEqual([]);
  });
});

describe('fleet rows and totals', () => {
  const row = toFleetRow(asset(), inventory(), NOW, NOW);

  it('summarizes one server from its inventory', () => {
    expect(row).toMatchObject({
      sockets: 2, cores: 64, threads: 128, cpuVendor: 'Intel', cpuGeneration: '3rd Gen Xeon Scalable (Ice Lake)',
      ramGiB: 128, ramType: 'DDR4', dimmSlots: 6, dimmsPopulated: 4, dimmsEmpty: 2, largestDimmGiB: 32,
      storageGB: 11840, driveCount: 2, raid: ['RAID1'], health: 'Warning', warranty: 'expiring30',
    });
    expect(row.drives).toMatchObject({ NVMe: 1, HDD: 1 });
    expect(row.problems).toEqual(['DIMM 4: Warning']);
  });

  it('marks servers without inventory as Unknown and totals the fleet', () => {
    const empty = toFleetRow(asset({ id: 'a2', hostname: 'no-inv', rack: 'B-14', rackUnit: '20', heightU: 2 }), null, null, NOW);
    expect(empty).toMatchObject({ health: 'Unknown', cores: 0, hasInventory: false });
    const t = fleetTotals([row, empty]);
    expect(t).toMatchObject({ servers: 2, withInventory: 1, cores: 64, ramGiB: 128, storageTB: 11.84 });
    expect(t.health).toMatchObject({ Warning: 1, Unknown: 1 });
  });

  it('filters by datacenter, CPU, RAM and storage type', () => {
    const other = toFleetRow(asset({ id: 'a3', datacenter: 'Yotta' }), { ...inventory(), drives: [] }, NOW, NOW);
    expect(filterRows([row, other], { datacenter: 'wdc-80' })).toHaveLength(1);
    expect(filterRows([row, other], { cpu: 'ice lake' })).toHaveLength(2);
    expect(filterRows([row, other], { storageType: 'NVMe' })).toEqual([row]);
    expect(filterRows([row, other], { ramMinGiB: 256 })).toHaveLength(0);
  });

  it('computes rack utilization, memory headroom and warranty buckets', () => {
    expect(unitsOf({ heightU: null, rackUnit: '18-19' })).toEqual({ units: 2, assumed: false });
    expect(unitsOf({ heightU: null, rackUnit: '18' })).toEqual({ units: 1, assumed: true });
    const racks = rackUtilization([row, toFleetRow(asset({ id: 'a4', rackUnit: '20', heightU: 4 }), null, null, NOW)], 42);
    expect(racks[0]).toMatchObject({ datacenter: 'WDC-80', rack: 'B-14', usedU: 6, freeU: 36, servers: 2, percent: 14 });
    expect(memoryHeadroom([row])).toMatchObject({ expandableGiB: 64, emptySlots: 2 });
    expect(warrantyBucket(new Date('2026-09-01'), NOW)).toBe('expired');
    expect(warrantyBucket(null, NOW)).toBe('unknown');
    expect(warrantyBucket(new Date('2028-01-01'), NOW)).toBe('active');
  });

  it('forecasts growth only with enough history', () => {
    expect(forecast([{ takenAt: NOW, servers: 10, cores: 100, ramGiB: 1000, storageTB: 10 }], NOW).ready).toBe(false);
    const pts = [0, 10, 20, 30].map((d) => ({ takenAt: new Date(NOW.getTime() - (30 - d) * 86_400_000), servers: 10 + d, cores: 100, ramGiB: 1000, storageTB: 10 }));
    const f = forecast(pts, NOW);
    expect(f.ready).toBe(true);
    if (f.ready) {
      expect(f.metrics.servers.d30).toBe(70);
      expect(f.metrics.servers.perMonth).toBe(30);
      expect(f.metrics.cores.d90).toBe(100);
    }
  });
});

describe('reports', () => {
  const row = toFleetRow(asset(), inventory(), NOW, NOW);
  const invs = new Map([[row.id, inventory()]]);

  it('builds the four reports', () => {
    const servers = buildReport('servers', [row], invs);
    expect(servers.rows[0][2]).toBe('2 × Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz (64C/128T)');
    expect(servers.rows[0]).toHaveLength(servers.columns.length);
    expect(String(servers.rows[0][5])).toContain('S/N');
    const mem = buildReport('memory', [row], invs);
    expect(mem.rows).toHaveLength(4); // 4 installed DIMMs; the 2 empty slots are not listed
    expect(mem.rows.every((r) => r[3] !== 'Empty')).toBe(true);
    expect(mem.rows[0].slice(0, 4)).toEqual(['gpu-node-07', '10.12.14.40\nBMC 10.12.14.4', 'DIMM 1', '32 GB']);
    for (const t of ['servers', 'memory', 'storage', 'assets'] as const) {
      const rep = buildReport(t, [row], invs);
      expect(rep.columns[1].header).toBe('IP / BMC');
      for (const line of rep.rows) expect(line).toHaveLength(rep.columns.length);
    }
    expect(mem.totals).toContain('2 empty slots');
    const sto = buildReport('storage', [row], invs);
    expect(sto.rows.map((r) => r[6])).toEqual(['Boot (RAID1)', 'Unassigned']);
    expect(buildReport('assets', [row], invs).rows[0]).toEqual(expect.arrayContaining(['WEB-1', '2024-03-15', '2026-11-01', '≤ 30 days']));
  });

  it('exports CSV (formula-safe), Excel and PDF', async () => {
    const r = buildReport('servers', [{ ...row, hostname: '=cmd()' }], invs);
    const csv = toCsv(r).toString('utf8');
    expect(csv).toContain("'=cmd()");
    const xlsx = await toXlsx(r, { org: 'Webyne', generatedAt: NOW, filters: '' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ExcelJS.Buffer);
    expect(wb.worksheets[0].getRow(4).getCell(1).text).toBe('Server');
    const pdf = await toPdf(r, { org: 'Webyne', generatedAt: NOW, filters: '' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

describe('import dates', () => {
  it.each([
    ['2024-03-15', '2024-03-15'],
    ['15-03-2024', '2024-03-15'],
    ['15/03/2024', '2024-03-15'],
    ['31/02/2024', null],
    ['tomorrow', null],
  ])('%s -> %s', (input, out) => expect(parseDay(input)).toBe(out));
});

describe('firmware check', () => {
  it('reads version numbers out of vendor strings', () => {
    expect(versionParts('U58 v2.10 (11/14/2024)')).toEqual([2, 10]);
    expect(versionParts('1.62 Jun 10 2024')).toEqual([1, 62]);
    expect(versionParts('2.65.65.65')).toEqual([2, 65, 65, 65]);
    expect(versionParts(null)).toBeNull();
    expect(compareVersions([2, 9], [2, 10])).toBeLessThan(0);
  });

  it('lists servers behind the newest firmware of their model', () => {
    const base = toFleetRow(asset(), inventory(), NOW, NOW);
    const rows = [
      { ...base, id: 'a', hostname: 'a', biosVersion: '2.10.0', bmcFirmware: '1.62' },
      { ...base, id: 'b', hostname: 'b', biosVersion: '2.9.4', bmcFirmware: '1.62' },
      { ...base, id: 'c', hostname: 'c', biosVersion: '2.10.0', bmcFirmware: '1.55' },
      { ...base, id: 'd', hostname: 'd', model: 'Other', biosVersion: '1.0', bmcFirmware: '1.0' },
    ];
    const gaps = firmwareGaps(rows);
    expect(gaps).toHaveLength(2);
    expect(gaps.find((g) => g.component === 'BIOS')).toMatchObject({ newest: '2.10.0', behind: [{ id: 'b', version: '2.9.4' }] });
    expect(gaps.find((g) => g.component === 'BMC')).toMatchObject({ newest: '1.62', behind: [{ id: 'c', version: '1.55' }] });
  });
});
