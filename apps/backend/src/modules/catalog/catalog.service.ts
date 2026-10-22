import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AssetType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AuditService } from '../audit/audit.service';

type Actor = { sub: string };
const key = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

export interface ModelInput {
  vendor?: string;
  model?: string;
  type?: AssetType;
  heightU?: number | null;
  powerWatts?: number | null;
  bladeSlots?: number | null;
  networkPorts?: number | null;
  notes?: string | null;
}
export interface FieldInput {
  key?: string;
  label?: string;
  type?: string;
  options?: string[];
  appliesTo?: AssetType[];
  position?: number;
}
export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'url'] as const;

/**
 * The organization's catalog: hardware models (height, power, bays), extra fields kept on devices, and tags.
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  // ── Models ─────────────────────────────────────────────────────────

  async models(orgId: string) {
    const [models, assets] = await Promise.all([
      this.prisma.deviceModel.findMany({ where: { organizationId: orgId }, orderBy: [{ vendor: 'asc' }, { model: 'asc' }] }),
      this.prisma.asset.findMany({ where: { organizationId: orgId }, select: { vendor: true, model: true, heightU: true } }),
    ]);
    const known = new Set(models.map((m) => `${key(m.vendor)}|${key(m.model)}`));
    const usage = new Map<string, { total: number; noHeight: number; vendor: string; model: string }>();
    for (const a of assets) {
      if (!a.model?.trim()) continue;
      const k = `${key(a.vendor)}|${key(a.model)}`;
      const u = usage.get(k) ?? { total: 0, noHeight: 0, vendor: a.vendor?.trim() ?? '', model: a.model.trim() };
      u.total++;
      if (!a.heightU) u.noHeight++;
      usage.set(k, u);
    }
    return {
      models: models.map((m) => ({ ...m, devices: usage.get(`${key(m.vendor)}|${key(m.model)}`)?.total ?? 0, withoutHeight: usage.get(`${key(m.vendor)}|${key(m.model)}`)?.noHeight ?? 0 })),
      // Models found on devices but not in the catalog yet
      uncatalogued: [...usage].filter(([k]) => !known.has(k)).map(([, u]) => ({ vendor: u.vendor, model: u.model, devices: u.total })).sort((a, b) => b.devices - a.devices),
    };
  }

  async createModel(orgId: string, dto: ModelInput & { vendor: string; model: string }, actor: Actor) {
    const vendor = dto.vendor.trim();
    const model = dto.model.trim();
    if (await this.prisma.deviceModel.findFirst({ where: { organizationId: orgId, vendor: { equals: vendor, mode: 'insensitive' }, model: { equals: model, mode: 'insensitive' } } })) {
      throw new ConflictException('This model is already in the catalog');
    }
    const m = await this.prisma.deviceModel.create({ data: { organizationId: orgId, vendor, model, ...this.modelFields(dto) } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'MODEL_CREATE', resource: 'device_model', resourceId: m.id, newValue: { vendor, model } });
    return m;
  }

  async updateModel(id: string, orgId: string, dto: ModelInput, actor: Actor) {
    await this.ownModel(id, orgId);
    const m = await this.prisma.deviceModel.update({ where: { id }, data: { ...(dto.vendor && { vendor: dto.vendor.trim() }), ...(dto.model && { model: dto.model.trim() }), ...this.modelFields(dto) } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'MODEL_UPDATE', resource: 'device_model', resourceId: id, newValue: { ...dto } });
    return m;
  }

  async removeModel(id: string, orgId: string, actor: Actor) {
    const m = await this.ownModel(id, orgId);
    await this.prisma.deviceModel.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'MODEL_DELETE', resource: 'device_model', resourceId: id, oldValue: { vendor: m.vendor, model: m.model } });
    return { deleted: true };
  }

  /** Writes the model's height onto its devices that have none (so it also shows on the server page). */
  async applyHeight(id: string, orgId: string, actor: Actor) {
    const m = await this.ownModel(id, orgId);
    if (!m.heightU) throw new BadRequestException('Set the height of the model first');
    const r = await this.prisma.asset.updateMany({
      where: { organizationId: orgId, heightU: null, vendor: { equals: m.vendor, mode: 'insensitive' }, model: { equals: m.model, mode: 'insensitive' } },
      data: { heightU: m.heightU },
    });
    await this.audit.log({ orgId, userId: actor.sub, action: 'MODEL_APPLY_HEIGHT', resource: 'device_model', resourceId: id, newValue: { count: r.count, heightU: m.heightU } });
    return { updated: r.count };
  }

  private async ownModel(id: string, orgId: string) {
    const m = await this.prisma.deviceModel.findFirst({ where: { id, organizationId: orgId } });
    if (!m) throw new NotFoundException('Model not found');
    return m;
  }

  private modelFields(d: ModelInput) {
    return {
      ...(d.type && { type: d.type }),
      ...(d.heightU !== undefined && { heightU: d.heightU }),
      ...(d.powerWatts !== undefined && { powerWatts: d.powerWatts }),
      ...(d.bladeSlots !== undefined && { bladeSlots: d.bladeSlots }),
      ...(d.networkPorts !== undefined && { networkPorts: d.networkPorts }),
      ...(d.notes !== undefined && { notes: d.notes?.trim() || null }),
    };
  }

  // ── Custom fields ──────────────────────────────────────────────────

  fields(orgId: string) {
    return this.prisma.customField.findMany({ where: { organizationId: orgId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  async createField(orgId: string, dto: FieldInput & { label: string }, actor: Actor) {
    const label = dto.label.trim();
    const k = (dto.key?.trim() || label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    if (!k) throw new BadRequestException('Give the field a name');
    if (await this.prisma.customField.findFirst({ where: { organizationId: orgId, key: k } })) throw new ConflictException('A field with this name exists');
    const type = (FIELD_TYPES as readonly string[]).includes(dto.type ?? '') ? dto.type! : 'text';
    const options = type === 'select' ? [...new Set((dto.options ?? []).map((o) => o.trim()).filter(Boolean))] : [];
    if (type === 'select' && !options.length) throw new BadRequestException('A list field needs at least one choice');
    const f = await this.prisma.customField.create({ data: { organizationId: orgId, key: k, label, type, options, appliesTo: dto.appliesTo ?? [], position: dto.position ?? 0 } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'CUSTOM_FIELD_CREATE', resource: 'custom_field', resourceId: f.id, newValue: { key: k, type } });
    return f;
  }

  async updateField(id: string, orgId: string, dto: FieldInput, actor: Actor) {
    const f = await this.prisma.customField.findFirst({ where: { id, organizationId: orgId } });
    if (!f) throw new NotFoundException('Field not found');
    const options = dto.options ? [...new Set(dto.options.map((o) => o.trim()).filter(Boolean))] : undefined;
    const u = await this.prisma.customField.update({
      where: { id },
      data: { ...(dto.label && { label: dto.label.trim() }), ...(options && { options }), ...(dto.appliesTo && { appliesTo: dto.appliesTo }), ...(dto.position !== undefined && { position: dto.position }) },
    });
    await this.audit.log({ orgId, userId: actor.sub, action: 'CUSTOM_FIELD_UPDATE', resource: 'custom_field', resourceId: id, newValue: { ...dto } });
    return u;
  }

  /** Removes the field; values already saved on devices stay in their data but are no longer shown. */
  async removeField(id: string, orgId: string, actor: Actor) {
    const f = await this.prisma.customField.findFirst({ where: { id, organizationId: orgId } });
    if (!f) throw new NotFoundException('Field not found');
    await this.prisma.customField.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'CUSTOM_FIELD_DELETE', resource: 'custom_field', resourceId: id, oldValue: { key: f.key } });
    return { deleted: true };
  }

  /** Saves custom field values on a device, checked against each field's type. Empty removes the value. */
  async setValues(assetId: string, orgId: string, values: Record<string, unknown>, actor: Actor) {
    const asset = await this.prisma.asset.findFirst({ where: { id: assetId, organizationId: orgId }, select: { id: true, assetType: true, customFields: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    const defs = new Map((await this.fields(orgId)).map((f) => [f.key, f]));
    const next = { ...((asset.customFields ?? {}) as Record<string, unknown>) };
    for (const [k, raw] of Object.entries(values)) {
      const f = defs.get(k);
      if (!f) throw new BadRequestException(`Unknown field "${k}"`);
      if (f.appliesTo.length && !f.appliesTo.includes(asset.assetType)) throw new BadRequestException(`"${f.label}" is not used on this type of device`);
      const v = raw === null || raw === undefined ? '' : String(raw).trim();
      if (!v) {
        delete next[k];
        continue;
      }
      if (v.length > 500) throw new BadRequestException(`"${f.label}" is too long`);
      if (f.type === 'number' && !/^-?\d+(\.\d+)?$/.test(v)) throw new BadRequestException(`"${f.label}" must be a number`);
      if (f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) throw new BadRequestException(`"${f.label}" must be a date`);
      if (f.type === 'url' && !/^https?:\/\/\S+$/i.test(v)) throw new BadRequestException(`"${f.label}" must start with http:// or https://`);
      if (f.type === 'select' && !f.options.includes(v)) throw new BadRequestException(`"${f.label}" must be one of: ${f.options.join(', ')}`);
      next[k] = f.type === 'number' ? Number(v) : v;
    }
    await this.prisma.asset.update({ where: { id: assetId }, data: { customFields: next as Prisma.InputJsonValue } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'CUSTOM_FIELDS_SET', resource: 'asset', resourceId: assetId, newValue: values });
    return next;
  }

  // ── Tags ───────────────────────────────────────────────────────────

  async tags(orgId: string) {
    const scope = await this.access.assetWhere();
    const assets = await this.prisma.asset.findMany({ where: { AND: [{ organizationId: orgId }, scope] }, select: { tags: true } });
    const count = new Map<string, number>();
    for (const a of assets) for (const t of a.tags) count.set(t, (count.get(t) ?? 0) + 1);
    return [...count].map(([tag, devices]) => ({ tag, devices })).sort((a, b) => b.devices - a.devices || a.tag.localeCompare(b.tag));
  }

  /** Renames (or merges into an existing tag) on every device, and in staff access limits that use it. */
  async renameTag(orgId: string, from: string, to: string, actor: Actor) {
    const target = to.trim();
    if (!target) throw new BadRequestException('Give the new name');
    if (target.length > 40) throw new BadRequestException('Tags are at most 40 characters');
    const assets = await this.prisma.asset.findMany({ where: { organizationId: orgId, tags: { has: from } }, select: { id: true, tags: true } });
    const policies = await this.prisma.accessPolicy.findMany({ where: { organizationId: orgId, scopeType: 'tag', scopeValues: { has: from } }, select: { id: true, scopeValues: true } });
    const swap = (list: string[]) => [...new Set(list.map((t) => (t === from ? target : t)))];
    await this.prisma.$transaction([
      ...assets.map((a) => this.prisma.asset.update({ where: { id: a.id }, data: { tags: swap(a.tags) } })),
      ...policies.map((p) => this.prisma.accessPolicy.update({ where: { id: p.id }, data: { scopeValues: swap(p.scopeValues) } })),
    ]);
    await this.audit.log({ orgId, userId: actor.sub, action: 'TAG_RENAME', resource: 'tag', newValue: { from, to: target, devices: assets.length } });
    return { updated: assets.length };
  }

  async removeTag(orgId: string, tag: string, actor: Actor) {
    const assets = await this.prisma.asset.findMany({ where: { organizationId: orgId, tags: { has: tag } }, select: { id: true, tags: true } });
    const inPolicy = await this.prisma.accessPolicy.count({ where: { organizationId: orgId, scopeType: 'tag', scopeValues: { has: tag } } });
    if (inPolicy) throw new ConflictException(`${inPolicy} staff access limit${inPolicy === 1 ? ' uses' : 's use'} this tag; change ${inPolicy === 1 ? 'it' : 'them'} first`);
    await this.prisma.$transaction(assets.map((a) => this.prisma.asset.update({ where: { id: a.id }, data: { tags: a.tags.filter((t) => t !== tag) } })));
    await this.audit.log({ orgId, userId: actor.sub, action: 'TAG_DELETE', resource: 'tag', oldValue: { tag, devices: assets.length } });
    return { updated: assets.length };
  }
}
