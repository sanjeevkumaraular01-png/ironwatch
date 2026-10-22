import { BadRequestException } from '@nestjs/common';
import { SlaService } from './sla.service';

const at = (iso: string) => new Date(iso);

function service(scope: Record<string, unknown> = {}) {
  const queries: unknown[] = [];
  const prisma = {
    asset: {
      findMany: jest.fn(async (q: unknown) => {
        queries.push(q);
        return [
          { id: 'a1', hostname: 'web-1', ipAddress: '10.0.0.1', status: 'ONLINE', createdAt: at('2026-01-01T00:00:00Z'), customer: { name: 'Acme' } },
          { id: 'a2', hostname: null, ipAddress: '10.0.0.2', status: 'OFFLINE', createdAt: at('2026-01-01T00:00:00Z'), customer: null },
        ];
      }),
    },
    eventLog: {
      findMany: jest.fn(async (q: { where: { occurredAt: { lte?: Date } } }) =>
        q.where.occurredAt.lte
          ? [{ assetId: 'a2', occurredAt: at('2026-08-20T00:00:00Z'), details: { from: 'ONLINE', to: 'OFFLINE' } }]
          : [
              { assetId: 'a1', occurredAt: at('2026-09-10T00:00:00Z'), details: { from: 'ONLINE', to: 'OFFLINE' } },
              { assetId: 'a1', occurredAt: at('2026-09-10T03:00:00Z'), details: { from: 'OFFLINE', to: 'ONLINE' } },
              { assetId: 'a1', occurredAt: at('2026-09-11T00:00:00Z'), details: { note: 'not a status change' } },
            ],
      ),
    },
    organization: { findUnique: async () => ({ name: 'Webyne' }) },
    customer: { findFirst: async () => ({ name: 'Acme' }) },
  };
  const svc = new SlaService(prisma as never, { assetWhere: async () => scope } as never);
  return { svc, prisma, queries };
}

describe('SLA report', () => {
  it('computes each server from its own status history, including the status carried in from before the month', async () => {
    const { svc } = service();
    const r = await svc.report('o1', '2026-09');
    const web = r.servers.find((s) => s.id === 'a1')!;
    expect(web.downMinutes).toBe(180);
    expect(web.outages).toHaveLength(1);
    expect(web.percent).toBe(99.583); // 180 of 43200 minutes
    const down = r.servers.find((s) => s.id === 'a2')!;
    expect(down.hostname).toBe('10.0.0.2');
    expect(down.percent).toBe(0);
    expect(down.outages[0].ongoing).toBe(true);
    expect(r.average).toBe(49.792);
    expect(r.partial).toBe(false);
  });

  it('limits the servers to the caller scope and the chosen customer', async () => {
    const { svc, queries } = service({ customerId: 'c-own' });
    await svc.report('o1', '2026-09', 'c9');
    expect(JSON.stringify(queries[0])).toContain('"customerId":"c-own"');
    expect(JSON.stringify(queries[0])).toContain('"customerId":"c9"');
    expect(JSON.stringify(queries[0])).toContain('"organizationId":"o1"');
  });

  it('refuses bad or future months', async () => {
    const { svc } = service();
    await expect(svc.report('o1', 'Sept')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.report('o1', '2999-01')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exports a PDF and CSV with one row per server', async () => {
    const { svc } = service();
    const pdf = await svc.export('o1', '2026-09', 'pdf', 'c1');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.filename).toBe('ironwatch-uptime-2026-09-acme.pdf');
    const csv = (await svc.export('o1', '2026-09', 'csv')).body.toString();
    expect(csv).toContain('web-1,Acme,99.583%,3 h,1,3 h');
    expect(csv.trim().split('\r\n')).toHaveLength(3);
  });
});
