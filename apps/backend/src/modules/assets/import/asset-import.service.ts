import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AssetType, CredentialType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AssetsService } from '../assets.service';
import { CredentialsService } from '../credentials.service';
import { privateBmcRequiresAgent } from '../../../common/utils/network-policy';
import { buildTemplate, checkRows, CheckedRow, ImportContext, MAX_IMPORT_ROWS, readSpreadsheet } from './asset-import.util';
import { AccessService } from '../../../common/access/access.service';

export interface ImportCredential {
  type?: CredentialType;
  username?: string;
  password?: string;
  port?: number;
}

export interface BulkUpdate {
  ids: string[];
  set?: { datacenter?: string; rack?: string; type?: AssetType; vendor?: string; model?: string; agentId?: string | null; purchaseDate?: string; warrantyExpiry?: string; heightU?: number };
  addTags?: string[];
  removeTags?: string[];
}

@Injectable()
export class AssetImportService {
  private readonly logger = new Logger(AssetImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  private async context(orgId: string): Promise<ImportContext> {
    const [agents, existing] = await Promise.all([
      this.prisma.agent.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, allowedNetworks: true } }),
      this.prisma.asset.findMany({ where: { organizationId: orgId }, select: { ipAddress: true, ipmiAddress: true } }),
    ]);
    const used = new Set<string>();
    for (const a of existing) for (const addr of [a.ipAddress, a.ipmiAddress]) if (addr?.trim()) used.add(addr.trim().toLowerCase());
    return { agents, existing: used, privateNeedsAgent: privateBmcRequiresAgent() };
  }

  async template(orgId: string) {
    const agents = await this.prisma.agent.findMany({ where: { organizationId: orgId }, select: { name: true }, orderBy: { name: 'asc' } });
    return buildTemplate(agents.map((a) => a.name));
  }

  private async check(orgId: string, file?: { buffer: Buffer; originalname: string; size: number }) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose an .xlsx or .csv file');
    if (!/\.(xlsx|csv)$/i.test(file.originalname)) throw new BadRequestException('Only .xlsx (Excel) and .csv files are supported');
    let raw;
    try {
      raw = await readSpreadsheet(file.buffer, file.originalname);
    } catch (err) {
      throw new BadRequestException(`Could not read the file: ${err instanceof Error ? err.message : err}`);
    }
    if (!raw.length) throw new BadRequestException('No rows found. The first row must be the column headers (download the template).');
    if (raw.length > MAX_IMPORT_ROWS) throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} rows per file (this one has ${raw.length})`);
    const rows = checkRows(raw, await this.context(orgId));
    const summary = {
      total: rows.length,
      ok: rows.filter((r) => r.status === 'ok').length,
      duplicates: rows.filter((r) => r.status === 'duplicate').length,
      errors: rows.filter((r) => r.status === 'error').length,
    };
    return { rows, summary };
  }

  /** Checks a file without saving anything. */
  preview(orgId: string, file?: { buffer: Buffer; originalname: string; size: number }) {
    return this.check(orgId, file);
  }

  /** Creates the valid rows of the file (validated again here); duplicates and invalid rows are skipped. */
  async commit(orgId: string, userId: string, file: { buffer: Buffer; originalname: string; size: number } | undefined, credential?: ImportCredential) {
    await this.access.assertUnrestricted();
    const { rows } = await this.check(orgId, file);
    const useCredential = !!credential?.username && !!credential?.password;
    const results: Array<{ row: number; status: 'created' | 'skipped' | 'failed'; id?: string; hostname?: string; message?: string }> = [];

    for (const r of rows as CheckedRow[]) {
      if (r.status !== 'ok' || !r.data) {
        results.push({ row: r.row, status: 'skipped', message: r.messages.join('; ') });
        continue;
      }
      const { agentName: _n, agentId, ...data } = r.data;
      try {
        const asset = await this.assets.create(orgId, { ...data, agentId: agentId ?? undefined } as never, userId);
        if (useCredential) {
          await this.credentials.create(asset.id, {
            type: credential!.type ?? 'REDFISH',
            username: credential!.username,
            password: credential!.password,
            port: credential!.port ?? 443,
            isDefault: true,
          } as never);
        }
        results.push({ row: r.row, status: 'created', id: asset.id, hostname: asset.hostname ?? undefined });
      } catch (err) {
        results.push({ row: r.row, status: 'failed', message: err instanceof Error ? err.message : String(err) });
      }
    }

    const created = results.filter((x) => x.status === 'created').length;
    void this.audit.log({
      userId,
      orgId,
      action: 'ASSET_IMPORT',
      resource: 'asset',
      metadata: {
        file: file?.originalname,
        rows: rows.length,
        created,
        skipped: results.filter((x) => x.status === 'skipped').length,
        failed: results.filter((x) => x.status === 'failed').length,
        withCredential: useCredential ? `${credential!.type ?? 'REDFISH'}:${credential!.username}` : false,
      },
    });
    this.logger.log(`Imported ${created}/${rows.length} servers from ${file?.originalname}`);
    return { created, results };
  }

  /** Same change on many servers: location, type, vendor/model, DC agent, tags added or removed. */
  async bulkUpdate(orgId: string, userId: string, dto: BulkUpdate) {
    await this.access.assertUnrestricted();
    const ids = [...new Set(dto.ids ?? [])];
    if (!ids.length) throw new BadRequestException('Select at least one server');
    if (ids.length > MAX_IMPORT_ROWS) throw new BadRequestException(`At most ${MAX_IMPORT_ROWS} servers at once`);
    const assets = await this.prisma.asset.findMany({ where: { id: { in: ids }, organizationId: orgId }, select: { id: true, tags: true } });
    if (assets.length !== ids.length) throw new BadRequestException('Some selected servers were not found');

    const set = dto.set ?? {};
    if (set.agentId) {
      const agent = await this.prisma.agent.findFirst({ where: { id: set.agentId, organizationId: orgId }, select: { id: true } });
      if (!agent) throw new BadRequestException('DC agent not found');
    }
    if (set.type && !Object.values(AssetType).includes(set.type)) throw new BadRequestException(`Unknown type ${set.type}`);
    const clean = (s?: string) => (s === undefined ? undefined : s.trim() || null);
    const data: Prisma.AssetUpdateManyMutationInput & { agentId?: string | null } = {
      ...(set.datacenter !== undefined && { datacenter: clean(set.datacenter) }),
      ...(set.rack !== undefined && { rack: clean(set.rack) }),
      ...(set.type && { assetType: set.type }),
      ...(set.vendor !== undefined && { vendor: clean(set.vendor) }),
      ...(set.model !== undefined && { model: clean(set.model) }),
      ...(set.agentId !== undefined && { agentId: set.agentId || null }),
      ...(set.purchaseDate && { purchaseDate: new Date(set.purchaseDate) }),
      ...(set.warrantyExpiry && { warrantyExpiry: new Date(set.warrantyExpiry) }),
      ...(set.heightU && { heightU: set.heightU }),
    };

    const add = (dto.addTags ?? []).map((t) => t.trim()).filter((t) => t && t.length <= 32);
    const remove = new Set((dto.removeTags ?? []).map((t) => t.trim().toLowerCase()));
    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(data).length) await tx.asset.updateMany({ where: { id: { in: ids }, organizationId: orgId }, data });
      if (add.length || remove.size) {
        for (const a of assets) {
          const tags = a.tags.filter((t) => !remove.has(t.toLowerCase()));
          for (const t of add) if (!tags.some((o) => o.toLowerCase() === t.toLowerCase())) tags.push(t);
          await tx.asset.update({ where: { id: a.id }, data: { tags: tags.slice(0, 20) } });
        }
      }
    });

    void this.audit.log({
      userId,
      orgId,
      action: 'ASSET_BULK_UPDATE',
      resource: 'asset',
      metadata: { count: ids.length, set, addTags: add, removeTags: [...remove] },
    });
    return { updated: ids.length };
  }
}
