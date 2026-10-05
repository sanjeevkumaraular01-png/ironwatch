import ExcelJS from 'exceljs';
import { buildTemplate, checkRows, IMPORT_COLUMNS, ImportContext, readSpreadsheet } from './asset-import.util';

const ctx = (over: Partial<ImportContext> = {}): ImportContext => ({
  agents: [{ id: 'ag1', name: 'VPS DC agent', allowedNetworks: ['10.12.12.0/24', '10.12.14.0/24'] }],
  existing: new Set(['10.12.14.4']),
  privateNeedsAgent: true,
  ...over,
});

async function filledTemplate(rows: Array<Record<string, string>>) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildTemplate(['VPS DC agent'])) as unknown as ExcelJS.Buffer);
  const ws = wb.getWorksheet('Servers')!;
  // Column keys are not stored in the file, so write values in column order
  for (const r of rows) ws.addRow(IMPORT_COLUMNS.map((c) => r[c.key] ?? null));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('asset import', () => {
  it('reads the template back, ignoring its EXAMPLE rows', async () => {
    const buf = await filledTemplate([{ hostname: 'srv-01', bmcAddress: '10.12.14.10', vendor: 'HPE' }]);
    const rows = await readSpreadsheet(buf, 'servers.xlsx');
    expect(rows).toHaveLength(1);
    expect(rows[0].values).toEqual({ hostname: 'srv-01', bmcAddress: '10.12.14.10', vendor: 'HPE' });
  });

  it('reads CSV with differently named headers', async () => {
    const csv = Buffer.from('Server Name,iLO IP,DC,Tags\nsrv-02,10.12.14.11,WDC-80,"Production, GPU"\n');
    const rows = await readSpreadsheet(csv, 'list.csv');
    expect(rows[0].values).toMatchObject({ hostname: 'srv-02', bmcAddress: '10.12.14.11', datacenter: 'WDC-80', tags: 'Production, GPU' });
  });

  it('normalizes a good row: type from vendor, agent from networks, tags, U', () => {
    const [r] = checkRows([{ row: 2, values: { bmcAddress: '10.12.14.20', vendor: 'HPE', rackUnit: 'U18', tags: 'Production; gpu, GPU' } }], ctx());
    expect(r.status).toBe('ok');
    expect(r.data).toMatchObject({ hostname: '10.12.14.20', ipmiAddress: '10.12.14.20', type: 'ILO', rackUnit: '18', tags: ['Production', 'gpu'], agentId: 'ag1' });
  });

  it('flags invalid addresses, unknown types and unknown agents', () => {
    const rows = checkRows(
      [
        { row: 2, values: { hostname: 'a' } },
        { row: 3, values: { bmcAddress: '10.12.14.300' } },
        { row: 4, values: { bmcAddress: '10.12.14.21', type: 'toaster' } },
        { row: 5, values: { bmcAddress: '10.12.14.22', reachedVia: 'Mumbai' } },
      ],
      ctx(),
    );
    expect(rows.map((r) => r.status)).toEqual(['error', 'error', 'error', 'error']);
    expect(rows[3].messages.join()).toMatch(/No DC agent named "Mumbai"/);
  });

  it('marks existing servers as duplicates and repeated addresses in the file as errors', () => {
    const rows = checkRows(
      [
        { row: 2, values: { bmcAddress: '10.12.14.4' } },
        { row: 3, values: { bmcAddress: '10.12.14.30' } },
        { row: 4, values: { bmcAddress: '10.12.14.30' } },
      ],
      ctx(),
    );
    expect(rows.map((r) => r.status)).toEqual(['duplicate', 'ok', 'error']);
    expect(rows[2].messages.join()).toMatch(/row 3/);
  });

  it('requires a DC agent for private addresses no agent covers', () => {
    const [r] = checkRows([{ row: 2, values: { bmcAddress: '192.168.50.10' } }], ctx());
    expect(r.status).toBe('error');
    expect(r.messages.join()).toMatch(/private address/);
    const [direct] = checkRows([{ row: 2, values: { bmcAddress: '103.99.38.33', reachedVia: 'direct' } }], ctx());
    expect(direct.status).toBe('ok');
    expect(direct.data?.agentId).toBeNull();
  });
});
