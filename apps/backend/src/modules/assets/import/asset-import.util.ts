import { AssetType } from '@prisma/client';
import ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { isHostOrIp } from '../../../common/validators/is-host-or-ip';
import { isPrivateAddress } from '../../../common/utils/network-policy';

export const MAX_IMPORT_ROWS = 1000;

/** Spreadsheet columns, in template order. Header matching ignores case, spaces and punctuation. */
export const IMPORT_COLUMNS = [
  { key: 'hostname', header: 'Hostname', example: 'EXAMPLE-gpu-node-07', help: 'Server name. Empty = the BMC or IP address is used. Rows named EXAMPLE-... are ignored.', aliases: ['name', 'server', 'servername', 'host'] },
  { key: 'ipAddress', header: 'IP Address', example: '10.12.14.40', help: 'Operating-system IP (optional if BMC Address is set).', aliases: ['ip', 'osip', 'serverip', 'hostip'] },
  { key: 'bmcAddress', header: 'BMC Address', example: '10.12.14.4', help: 'iLO / iDRAC / IPMI address IronWatch talks to.', aliases: ['bmc', 'bmcip', 'ipmi', 'ipmiaddress', 'ipmiip', 'iloip', 'ilo', 'idracip', 'idrac', 'managementip', 'oobip'] },
  { key: 'type', header: 'Type', example: 'iLO', help: 'Server, iLO, iDRAC, BMC, OpenBMC, Storage, Switch, PDU, UPS. Empty = from Vendor.', aliases: ['assettype', 'kind'] },
  { key: 'vendor', header: 'Vendor', example: 'HPE', help: 'HPE, Dell, Lenovo, Supermicro, NVIDIA, ...', aliases: ['make', 'manufacturer', 'brand'] },
  { key: 'model', header: 'Model', example: 'ProLiant DL380 Gen12', help: 'Optional.', aliases: [] },
  { key: 'serialNumber', header: 'Serial Number', example: 'CZ2D1234AB', help: 'Optional.', aliases: ['serial', 'sn', 'serialno'] },
  { key: 'datacenter', header: 'Datacenter', example: 'WDC-80', help: 'Site or data center name.', aliases: ['dc', 'site', 'location'] },
  { key: 'rack', header: 'Rack', example: 'B-14', help: 'Rack name or number.', aliases: ['rackname', 'rackno'] },
  { key: 'rackUnit', header: 'U', example: '18', help: 'Rack unit position, e.g. 18 or 18-19.', aliases: ['rackunit', 'unit', 'uposition', 'position'] },
  { key: 'heightU', header: 'Height U', example: '2', help: 'Server height in rack units (for rack utilization).', aliases: ['height', 'heightinu', 'size', 'units'] },
  { key: 'assetTag', header: 'Asset Tag', example: 'WEB-000123', help: 'Company asset / inventory number.', aliases: ['assetno', 'assetnumber', 'inventoryno', 'inventorynumber'] },
  { key: 'purchaseDate', header: 'Purchase Date', example: '2024-03-15', help: 'YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY or an Excel date.', aliases: ['purchased', 'purchasedon', 'dateofpurchase', 'invoicedate'] },
  { key: 'warrantyExpiry', header: 'Warranty Expiry', example: '2029-03-14', help: 'Warranty end date, same formats as Purchase Date.', aliases: ['warranty', 'warrantyend', 'warrantyenddate', 'warrantyuntil', 'supportend'] },
  { key: 'tags', header: 'Tags', example: 'Production, Compute', help: 'Comma-separated labels.', aliases: ['tag', 'labels'] },
  { key: 'reachedVia', header: 'Reached Via', example: '', help: 'DC agent name, or "direct". Empty = the agent whose networks contain the BMC address.', aliases: ['agent', 'dcagent', 'via'] },
] as const;

export type ImportKey = (typeof IMPORT_COLUMNS)[number]['key'];
export type RawRow = { row: number; values: Partial<Record<ImportKey, string>> };

export interface NormalizedAsset {
  hostname: string;
  ipAddress?: string;
  ipmiAddress?: string;
  type: AssetType;
  vendor?: string;
  model?: string;
  serialNumber?: string;
  datacenter?: string;
  rack?: string;
  rackUnit?: string;
  heightU?: number;
  assetTag?: string;
  purchaseDate?: string;
  warrantyExpiry?: string;
  tags: string[];
  agentId?: string | null;
  agentName?: string;
}

export interface CheckedRow {
  row: number;
  status: 'ok' | 'duplicate' | 'error';
  messages: string[];
  data?: NormalizedAsset;
}

export interface ImportContext {
  agents: Array<{ id: string; name: string; allowedNetworks: string[] }>;
  /** Addresses (lower-case) already used by servers of this organization */
  existing: Set<string>;
  privateNeedsAgent: boolean;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const HEADER_INDEX = new Map<string, ImportKey>();
for (const c of IMPORT_COLUMNS) for (const name of [c.key, c.header, ...c.aliases]) HEADER_INDEX.set(squash(name), c.key);

/** Reads the first sheet of an .xlsx or a .csv file into rows keyed by column. */
export async function readSpreadsheet(buffer: Buffer, filename: string): Promise<RawRow[]> {
  const wb = new ExcelJS.Workbook();
  let sheet: ExcelJS.Worksheet | undefined;
  if (/\.csv$/i.test(filename)) {
    sheet = await wb.csv.read(Readable.from(buffer));
  } else {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    sheet = wb.worksheets.find((w) => w.state !== 'hidden' && w.name.toLowerCase() !== 'help') ?? wb.worksheets[0];
  }
  if (!sheet) return [];

  // Header row: the first row that names at least one known column
  let headerRow = 0;
  const columns = new Map<number, ImportKey>();
  sheet.eachRow((r, n) => {
    if (headerRow) return;
    r.eachCell((cell, col) => {
      const key = HEADER_INDEX.get(squash(cell.text ?? ''));
      if (key) columns.set(col, key);
    });
    if (columns.size) headerRow = n;
  });
  if (!headerRow) return [];

  const rows: RawRow[] = [];
  sheet.eachRow((r, n) => {
    if (n <= headerRow) return;
    const values: RawRow['values'] = {};
    for (const [col, key] of columns) {
      const cell = r.getCell(col);
      // Excel date cells arrive as Date objects; keep them as YYYY-MM-DD
      const text = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : (cell.text ?? '').toString().trim();
      if (text) values[key] = text;
    }
    // The template's sample rows are named EXAMPLE-...; never import them
    if (Object.keys(values).length && !/^example-/i.test(values.hostname ?? '')) rows.push({ row: n, values });
  });
  return rows;
}

const TYPE_ALIASES: Record<string, AssetType> = {
  server: 'SERVER', ilo: 'ILO', hpeilo: 'ILO', hpe: 'ILO', idrac: 'IDRAC', dellidrac: 'IDRAC', dell: 'IDRAC',
  bmc: 'BMC', ipmi: 'BMC', openbmc: 'OPENBMC', storage: 'STORAGE', switch: 'SWITCH', pdu: 'PDU', ups: 'UPS', chassis: 'BLADE_CHASSIS', bladechassis: 'BLADE_CHASSIS', enclosure: 'BLADE_CHASSIS',
  vmware: 'VMWARE_HOST', esxi: 'VMWARE_HOST', vmwarehost: 'VMWARE_HOST', proxmox: 'PROXMOX_NODE', proxmoxnode: 'PROXMOX_NODE',
};

function toType(type: string | undefined, vendor: string | undefined): AssetType | null {
  if (type) return TYPE_ALIASES[squash(type)] ?? (Object.values(AssetType).includes(type.toUpperCase() as AssetType) ? (type.toUpperCase() as AssetType) : null);
  const v = squash(vendor ?? '');
  if (v.startsWith('hp')) return 'ILO';
  if (v.startsWith('dell')) return 'IDRAC';
  return 'SERVER';
}

/** YYYY-MM-DD from "2024-03-15", "15-03-2024" or "15/03/2024" (day first, as written in India). */
export function parseDay(s: string | undefined): string | null | undefined {
  if (!s) return undefined;
  const t = s.trim();
  let y: number, m: number, d: number;
  let mm = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (mm) [y, m, d] = [Number(mm[1]), Number(mm[2]), Number(mm[3])];
  else if ((mm = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [d, m, y] = [Number(mm[1]), Number(mm[2]), Number(mm[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 1990 || y > 2100) return null;
  return date.toISOString().slice(0, 10);
}

const ipToInt = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw = '32'] = cidr.split('/');
  const bits = Number(bitsRaw);
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(base) || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((ipToInt(ip) & mask) >>> 0) === ((ipToInt(base) & mask) >>> 0);
}

/** Agent whose allowed networks contain the address, most specific network first. */
export function agentForAddress(agents: ImportContext['agents'], ip: string | undefined) {
  if (!ip) return undefined;
  let best: { agent: ImportContext['agents'][number]; bits: number } | undefined;
  for (const a of agents) {
    for (const n of a.allowedNetworks) {
      const bits = Number(n.split('/')[1] ?? 32);
      if (inCidr(ip, n) && (!best || bits > best.bits)) best = { agent: a, bits };
    }
  }
  return best?.agent;
}

/** Validates and normalizes every row; duplicates are checked within the file and against existing servers. */
export function checkRows(rows: RawRow[], ctx: ImportContext): CheckedRow[] {
  const seen = new Map<string, number>();
  return rows.map(({ row, values: v }) => {
    const messages: string[] = [];
    const ip = v.ipAddress?.trim();
    const bmc = v.bmcAddress?.trim();
    if (!ip && !bmc) messages.push('IP Address or BMC Address is required');
    if (ip && !isHostOrIp(ip)) messages.push(`IP Address "${ip}" is not a valid IP or host name`);
    if (bmc && !isHostOrIp(bmc)) messages.push(`BMC Address "${bmc}" is not a valid IP or host name`);

    const type = toType(v.type, v.vendor);
    if (!type) messages.push(`Type "${v.type}" is unknown (use Server, iLO, iDRAC, BMC, OpenBMC, Storage, Switch, PDU, UPS)`);

    const rackUnit = v.rackUnit?.replace(/^U\s*/i, '');
    if (rackUnit && !/^\d{1,2}(-\d{1,2})?$/.test(rackUnit)) messages.push(`U "${v.rackUnit}" should look like 18 or 18-19`);

    const heightU = v.heightU ? Number(v.heightU.replace(/U$/i, '').trim()) : undefined;
    if (heightU !== undefined && !(Number.isInteger(heightU) && heightU >= 1 && heightU <= 60)) messages.push(`Height U "${v.heightU}" should be a whole number from 1 to 60`);
    const purchaseDate = parseDay(v.purchaseDate);
    if (purchaseDate === null) messages.push(`Purchase Date "${v.purchaseDate}" is not a date (use 2024-03-15 or 15-03-2024)`);
    const warrantyExpiry = parseDay(v.warrantyExpiry);
    if (warrantyExpiry === null) messages.push(`Warranty Expiry "${v.warrantyExpiry}" is not a date (use 2029-03-14 or 14-03-2029)`);
    if (v.assetTag && v.assetTag.length > 64) messages.push('Asset Tag is longer than 64 characters');

    const tags = (v.tags ?? '')
      .split(/[,;]/)
      .map((t) => t.trim())
      .filter(Boolean)
      .filter((t, i, all) => all.findIndex((o) => o.toLowerCase() === t.toLowerCase()) === i);
    if (tags.length > 20) messages.push('At most 20 tags');
    if (tags.some((t) => t.length > 32)) messages.push('Tags can be at most 32 characters');

    for (const [label, value, max] of [['Hostname', v.hostname, 255], ['Vendor', v.vendor, 100], ['Model', v.model, 150], ['Serial Number', v.serialNumber, 100], ['Datacenter', v.datacenter, 60], ['Rack', v.rack, 40]] as const) {
      if (value && value.length > max) messages.push(`${label} is longer than ${max} characters`);
    }

    // Network path: named agent, "direct", or the agent whose networks contain the BMC address
    const target = bmc || ip;
    let agentId: string | null | undefined;
    let agentName: string | undefined;
    const via = v.reachedVia?.trim();
    if (via && /^direct(ly)?$/i.test(via)) {
      agentId = null;
    } else if (via) {
      const named = ctx.agents.find((a) => a.name.toLowerCase() === via.toLowerCase());
      if (named) {
        agentId = named.id;
        agentName = named.name;
      } else {
        messages.push(`No DC agent named "${via}" (agents: ${ctx.agents.map((a) => a.name).join(', ') || 'none'})`);
      }
    } else {
      const auto = agentForAddress(ctx.agents, target);
      agentId = auto?.id ?? null;
      agentName = auto?.name;
    }
    if (target && !agentId && agentId !== undefined && ctx.privateNeedsAgent && isPrivateAddress(target)) {
      messages.push(`${target} is a private address but no DC agent covers it; add the network to an agent or set Reached Via`);
    }

    let status: CheckedRow['status'] = messages.length ? 'error' : 'ok';
    for (const addr of [bmc, ip].filter((a): a is string => !!a)) {
      const key = addr.toLowerCase();
      if (ctx.existing.has(key)) {
        if (status === 'ok') status = 'duplicate';
        messages.push(`${addr} is already used by an existing server`);
      } else if (seen.has(key)) {
        status = 'error';
        messages.push(`${addr} also appears in row ${seen.get(key)}`);
      }
    }
    for (const addr of [bmc, ip].filter((a): a is string => !!a)) if (!seen.has(addr.toLowerCase())) seen.set(addr.toLowerCase(), row);

    if (status === 'error') return { row, status, messages };
    return {
      row,
      status,
      messages,
      data: {
        hostname: v.hostname?.trim() || (target as string),
        ...(ip && { ipAddress: ip }),
        ...(bmc && { ipmiAddress: bmc }),
        type: type as AssetType,
        ...(v.vendor && { vendor: v.vendor.trim() }),
        ...(v.model && { model: v.model.trim() }),
        ...(v.serialNumber && { serialNumber: v.serialNumber.trim() }),
        ...(v.datacenter && { datacenter: v.datacenter.trim() }),
        ...(v.rack && { rack: v.rack.trim() }),
        ...(rackUnit && { rackUnit }),
        ...(heightU && { heightU }),
        ...(v.assetTag && { assetTag: v.assetTag.trim() }),
        ...(purchaseDate && { purchaseDate }),
        ...(warrantyExpiry && { warrantyExpiry }),
        tags,
        agentId,
        ...(agentName && { agentName }),
      },
    };
  });
}

/** The template workbook: one sheet to fill in (with two example rows) and a Help sheet. */
export async function buildTemplate(agentNames: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Webyne IronWatch';
  const ws = wb.addWorksheet('Servers', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = IMPORT_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: Math.max(14, c.header.length + 4, c.example.length + 2) }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.addRow(Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, c.example])));
  ws.addRow({ hostname: 'EXAMPLE-dgx-a100-01', ipAddress: '10.12.14.126', bmcAddress: '10.12.14.127', type: 'BMC', vendor: 'NVIDIA', model: 'DGX A100', datacenter: 'WDC-80', rack: 'B-15', rackUnit: '20-25', tags: 'Production, GPU' });
  for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r++) {
    ws.getCell(r, 4).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Server,iLO,iDRAC,BMC,OpenBMC,Storage,Switch,PDU,UPS"'] };
  }

  const help = wb.addWorksheet('Help');
  help.columns = [{ header: 'Column', width: 16 }, { header: 'What to enter', width: 90 }];
  help.getRow(1).font = { bold: true };
  for (const c of IMPORT_COLUMNS) help.addRow([c.header, c.help]);
  help.addRow([]);
  help.addRow(['Notes', 'Fill in from row 2. The EXAMPLE-... rows are ignored on import (you can delete them). Up to 1000 rows per file. Rows whose address already exists are skipped.']);
  help.addRow(['DC agents', agentNames.length ? agentNames.join(', ') : 'No DC agents yet (DC Agents page)']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
