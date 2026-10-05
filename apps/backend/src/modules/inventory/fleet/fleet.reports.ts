import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { HwInventory } from '../inventory.normalizer';
import { driveKind, FleetRow, unitsOf } from './fleet.util';

export type ReportType = 'servers' | 'memory' | 'storage' | 'assets';
export type ReportFormat = 'pdf' | 'xlsx' | 'csv';

export interface ReportColumn {
  header: string;
  width: number; // characters (Excel) / relative weight (PDF)
  align?: 'left' | 'right';
}

export interface Report {
  title: string;
  columns: ReportColumn[];
  rows: Array<Array<string | number>>;
  totals?: string;
}

export const REPORT_TITLES: Record<ReportType, string> = {
  servers: 'Server Inventory Report',
  memory: 'Memory (RAM) Inventory Report',
  storage: 'Storage Inventory Report',
  assets: 'Asset Report',
};

const gb = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} TB` : `${n} GB`);
/** Host IP, plus the BMC address when it differs, so every report line says which machine it is. */
const addresses = (r: FleetRow) => [r.ipAddress, r.bmcAddress && r.bmcAddress !== r.ipAddress ? `BMC ${r.bmcAddress}` : null].filter(Boolean).join('\n') || '—';
const location = (r: FleetRow) => [r.datacenter, r.rack, r.rackUnit ? `U${r.rackUnit}` : null].filter(Boolean).join(' / ') || '—';

/** Builds a report from the fleet rows and (for memory/storage) each server's stored inventory. */
export function buildReport(type: ReportType, rows: FleetRow[], inventories: Map<string, Partial<HwInventory>>): Report {
  if (type === 'servers') {
    return {
      title: REPORT_TITLES.servers,
      columns: [
        { header: 'Server', width: 22 },
        { header: 'IP / BMC', width: 18 },
        { header: 'CPU', width: 34 },
        { header: 'RAM', width: 24 },
        { header: 'Storage', width: 26 },
        { header: 'Vendor / Model / Serial', width: 26 },
        { header: 'Firmware', width: 18 },
        { header: 'Location', width: 18 },
        { header: 'Status', width: 10 },
        { header: 'Health', width: 9 },
      ],
      rows: rows.map((r) => [
        r.hostname,
        addresses(r),
        r.sockets ? `${r.sockets} × ${r.cpuModel ?? 'CPU'}${r.cores ? ` (${r.cores}C/${r.threads}T)` : ''}` : '—',
        r.ramGiB ? `${r.ramGiB} GB${r.ramType ? ` ${r.ramType}` : ''}${r.dimmSlots ? ` · ${r.dimmsPopulated}/${r.dimmSlots} slots` : ''}` : '—',
        r.driveCount
          ? `${gb(r.storageGB)} · ${Object.entries(r.drives).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ')}${r.raid.length ? ` · ${r.raid.join(', ')}` : ''}`
          : '—',
        [[r.vendor, r.model].filter(Boolean).join(' '), r.serialNumber && `S/N ${r.serialNumber}`].filter(Boolean).join('\n') || '—',
        [r.biosVersion && `BIOS ${r.biosVersion}`, r.bmcFirmware && `BMC ${r.bmcFirmware}`].filter(Boolean).join('\n') || '—',
        location(r),
        r.status,
        r.health,
      ]),
      totals: `${rows.length} servers · ${rows.reduce((s, r) => s + r.cores, 0)} cores · ${Math.round(rows.reduce((s, r) => s + r.ramGiB, 0))} GB RAM · ${gb(rows.reduce((s, r) => s + r.storageGB, 0))} raw storage`,
    };
  }

  if (type === 'memory') {
    const out: Report['rows'] = [];
    let populated = 0;
    let empty = 0;
    for (const r of rows) {
      // Only installed modules are listed; empty slots are counted in the totals line
      for (const d of inventories.get(r.id)?.memory ?? []) {
        if (!d.populated) {
          empty++;
          continue;
        }
        populated++;
        out.push([
          r.hostname,
          addresses(r),
          d.slot,
          `${d.sizeGiB ?? '?'} GB`,
          [d.type, d.moduleType].filter(Boolean).join(' ') || '—',
          d.speedMTs ? `${d.speedMTs} MT/s` : '',
          d.manufacturer ?? '',
          d.partNumber ?? '',
          d.serialNumber ?? '',
          d.health ?? '—',
        ]);
      }
    }
    return {
      title: REPORT_TITLES.memory,
      columns: [
        { header: 'Server', width: 20 },
        { header: 'IP / BMC', width: 17 },
        { header: 'DIMM Slot', width: 16 },
        { header: 'Capacity', width: 10, align: 'right' },
        { header: 'Type', width: 14 },
        { header: 'Speed', width: 11 },
        { header: 'Manufacturer', width: 14 },
        { header: 'Part Number', width: 22 },
        { header: 'Serial Number', width: 18 },
        { header: 'Health', width: 8 },
      ],
      rows: out,
      totals: `${populated} DIMMs installed · ${Math.round(rows.reduce((s, r) => s + r.ramGiB, 0))} GB total · ${empty} empty slots (not listed)`,
    };
  }

  if (type === 'storage') {
    const out: Report['rows'] = [];
    let total = 0;
    for (const r of rows) {
      const inv = inventories.get(r.id);
      const volumes = inv?.volumes ?? [];
      for (const d of (inv?.drives ?? []).filter((x) => x.state !== 'Absent')) {
        total += d.capacityGB ?? 0;
        const groups = volumes.filter((v) => v.driveIds.includes(d.id)).map((v) => `${v.name ?? v.id}${v.raidType ? ` (${v.raidType})` : ''}`);
        out.push([
          r.hostname,
          addresses(r),
          d.name ?? d.id,
          driveKind(d),
          d.protocol ?? '',
          d.capacityGB ? gb(d.capacityGB) : '—',
          groups.join(', ') || (volumes.length ? 'Unassigned' : '—'),
          d.model ?? '',
          d.manufacturer ?? '',
          d.serialNumber ?? '',
          d.lifeLeftPercent != null ? `${d.lifeLeftPercent}%` : '',
          d.health ?? '—',
        ]);
      }
    }
    return {
      title: REPORT_TITLES.storage,
      columns: [
        { header: 'Server', width: 18 },
        { header: 'IP / BMC', width: 17 },
        { header: 'Drive', width: 14 },
        { header: 'Type', width: 7 },
        { header: 'Protocol', width: 8 },
        { header: 'Capacity', width: 10, align: 'right' },
        { header: 'RAID Group', width: 18 },
        { header: 'Model', width: 18 },
        { header: 'Manufacturer', width: 12 },
        { header: 'Serial Number', width: 18 },
        { header: 'Life Left', width: 8, align: 'right' },
        { header: 'Health', width: 8 },
      ],
      rows: out,
      totals: `${out.length} drives · ${gb(total)} raw capacity`,
    };
  }

  return {
    title: REPORT_TITLES.assets,
    columns: [
      { header: 'Server', width: 22 },
      { header: 'IP / BMC', width: 18 },
      { header: 'Asset Tag', width: 14 },
      { header: 'Serial Number', width: 16 },
      { header: 'Vendor / Model', width: 30 },
      { header: 'Purchase Date', width: 13 },
      { header: 'Warranty Expiry', width: 14 },
      { header: 'Warranty', width: 12 },
      { header: 'Rack Location', width: 24 },
    ],
    rows: rows.map((r) => [
      r.hostname,
      addresses(r),
      r.assetTag ?? '',
      r.serialNumber ?? '',
      [r.vendor, r.model].filter(Boolean).join(' ') || '—',
      r.purchaseDate ?? '',
      r.warrantyExpiry ?? '',
      { expired: 'Expired', expiring30: '≤ 30 days', expiring90: '≤ 90 days', expiring365: '≤ 1 year', active: 'Active', unknown: 'Not entered' }[r.warranty],
      r.rack ? `${location(r)}${unitsOf(r).assumed ? '' : ` (${unitsOf(r).units}U)`}` : location(r),
    ]),
    totals: `${rows.length} servers · ${rows.filter((r) => r.warranty === 'expired').length} out of warranty · ${rows.filter((r) => r.warranty === 'expiring30' || r.warranty === 'expiring90').length} expiring within 90 days`,
  };
}

// ── Export formats ────────────────────────────────────────────────────────────

const csvCell = (v: string | number) => {
  const s = String(v ?? '').replace(/\n/g, ' ');
  // Guard against spreadsheet formula injection from BMC-supplied text
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(report: Report): Buffer {
  const lines = [report.columns.map((c) => csvCell(c.header)).join(','), ...report.rows.map((r) => r.map(csvCell).join(','))];
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'); // BOM: Excel opens UTF-8 correctly
}

export async function toXlsx(report: Report, meta: { org: string; generatedAt: Date; filters: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Webyne IronWatch';
  const ws = wb.addWorksheet(report.title.replace(/[^\w ]/g, '').slice(0, 31), { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = report.columns.map((c) => ({ width: c.width + 2 }));
  ws.addRow([report.title]).font = { bold: true, size: 14 };
  ws.addRow([`${meta.org} · generated ${meta.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC${meta.filters ? ` · ${meta.filters}` : ''}`]).font = { color: { argb: 'FF64748B' }, size: 9 };
  ws.addRow([]);
  const header = ws.addRow(report.columns.map((c) => c.header));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  });
  for (const r of report.rows) {
    const row = ws.addRow(r.map((v) => (typeof v === 'string' ? v.replace(/^[=+\-@]/, "'$&") : v)));
    row.alignment = { vertical: 'top', wrapText: true };
  }
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: report.columns.length } };
  report.columns.forEach((c, i) => {
    if (c.align === 'right') ws.getColumn(i + 1).alignment = { horizontal: 'right', vertical: 'top' };
  });
  if (report.totals) {
    ws.addRow([]);
    ws.addRow([report.totals]).font = { bold: true };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(report: Report, meta: { org: string; generatedAt: Date; filters: string }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32, bufferPages: true, info: { Title: report.title, Author: 'Webyne IronWatch' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const usable = doc.page.width - left - doc.page.margins.right;
    const weights = report.columns.reduce((s, c) => s + c.width, 0);
    const widths = report.columns.map((c) => (c.width / weights) * usable);
    const bottom = doc.page.height - doc.page.margins.bottom - 18;
    const navy = '#1e3a8a';

    const title = () => {
      doc.fillColor(navy).font('Helvetica-Bold').fontSize(15).text(report.title, left, doc.page.margins.top);
      doc.fillColor('#64748b').font('Helvetica').fontSize(8)
        .text(`Webyne IronWatch · ${meta.org} · generated ${meta.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC${meta.filters ? ` · ${meta.filters}` : ''}`);
      doc.moveDown(0.6);
    };
    const headerRow = () => {
      const y = doc.y;
      doc.rect(left, y, usable, 16).fill(navy);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5);
      let x = left;
      report.columns.forEach((c, i) => {
        doc.text(c.header, x + 3, y + 4.5, { width: widths[i] - 6, align: c.align ?? 'left', lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      doc.y = y + 16;
    };

    title();
    headerRow();
    doc.font('Helvetica').fontSize(7);
    report.rows.forEach((row, idx) => {
      const heights = row.map((v, i) => doc.heightOfString(String(v ?? ''), { width: widths[i] - 6 }));
      const h = Math.max(12, ...heights) + 5;
      if (doc.y + h > bottom) {
        doc.addPage();
        doc.y = doc.page.margins.top;
        headerRow();
        doc.font('Helvetica').fontSize(7);
      }
      const y = doc.y;
      if (idx % 2 === 1) doc.rect(left, y, usable, h).fill('#f1f5f9');
      let x = left;
      row.forEach((v, i) => {
        const text = String(v ?? '');
        const color = /^(Critical|Expired)$/.test(text) ? '#b91c1c' : /^(Warning|≤ 30 days|≤ 90 days)$/.test(text) ? '#b45309' : '#0f172a';
        doc.fillColor(color).text(text, x + 3, y + 3, { width: widths[i] - 6, align: report.columns[i].align ?? 'left' });
        x += widths[i];
      });
      doc.y = y + h;
    });
    if (!report.rows.length) doc.fillColor('#64748b').fontSize(9).text('No data for these filters.', left, doc.y + 8);
    if (report.totals) {
      if (doc.y + 24 > bottom) doc.addPage();
      doc.moveDown(0.6).fillColor(navy).font('Helvetica-Bold').fontSize(8.5).text(report.totals, left);
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fillColor('#94a3b8').font('Helvetica').fontSize(7)
        .text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - doc.page.margins.bottom - 8, { width: usable, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
