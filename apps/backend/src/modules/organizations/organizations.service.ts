import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrgRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { CreateOrganizationDto, InviteMemberDto, UpdateOrganizationDto } from './dto/organization.dto';

export { CreateOrganizationDto, InviteMemberDto, UpdateOrganizationDto } from './dto/organization.dto';

type SettingsBlob = Record<string, Record<string, unknown> | unknown>;

const SECTIONS = ['ldap', 'saml', 'notifications', 'security', 'features'] as const;
type Section = (typeof SECTIONS)[number];

// Fields inside a section that are stored encrypted and never echoed back
const SECRET_FIELDS: Record<Section, string[]> = {
  ldap: ['bindPassword'],
  saml: [],
  notifications: ['smtpPassword'],
  security: [],
  features: [],
};

/**
 * Modules an organisation can show or hide in the web UI. Hiding only removes them from the
 * interface; their APIs, data and background jobs keep running so they can be switched back on.
 */
export const FEATURE_DEFAULTS = {
  discovery: true,
  ipmi: true,
  firmware: true,
  kvm: true,
  // Opening the BMC's own web interface through IronWatch (off: KVM only)
  bmcWebConsole: false,
  virtualMedia: false,
  vmware: false,
  proxmox: false,
} as const;
export type FeatureKey = keyof typeof FEATURE_DEFAULTS;

function validateFeatures(patch: Record<string, unknown>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in FEATURE_DEFAULTS)) {
      throw new BadRequestException(`Unknown feature "${key}". Known: ${Object.keys(FEATURE_DEFAULTS).join(', ')}`);
    }
    if (typeof value !== 'boolean') throw new BadRequestException(`Feature "${key}" must be true or false`);
    out[key] = value;
  }
  return out;
}

@Injectable()
export class OrganizationsService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {}

  private get encKey(): string {
    return this.configService.get<string>('app.encryptionKey')!;
  }

  private presentSettings(settings: Prisma.JsonValue) {
    const blob = (settings ?? {}) as SettingsBlob;
    const out: Record<string, unknown> = {};
    for (const section of SECTIONS) {
      const raw = blob[section];
      if (!raw || typeof raw !== 'object') continue;
      const copy: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
      for (const field of SECRET_FIELDS[section]) {
        copy[`${field}Set`] = Boolean(copy[field]);
        delete copy[field];
      }
      out[section] = copy;
    }
    // Always present, so clients never have to guess the defaults
    out.features = { ...FEATURE_DEFAULTS, ...((out.features as Record<string, boolean> | undefined) ?? {}) };
    return out;
  }

  /** Decrypted secret for a settings section field (used by LDAP/SMTP integrations). */
  async getSecret(orgId: string, section: Section, field: string): Promise<string | undefined> {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const value = ((org?.settings as SettingsBlob | null)?.[section] as Record<string, unknown> | undefined)?.[field];
    if (typeof value !== 'string' || !value) return undefined;
    try {
      return EncryptionUtil.decrypt(value, this.encKey);
    } catch {
      return undefined;
    }
  }

  async findAll(pagination: PaginationDto) {
    const [items, total] = await Promise.all([
      this.prisma.organization.findMany({
        include: { _count: { select: { members: true, assets: true } } },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.organization.count(),
    ]);
    return paginate(items.map((o) => ({ ...o, settings: this.presentSettings(o.settings) })), total, pagination);
  }

  async findOne(id: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id },
      include: {
        _count: { select: { members: true, assets: true, teams: true, projects: true } },
      },
    });
    if (!org) throw new NotFoundException('Organization not found');
    const sections = this.presentSettings(org.settings);
    return { ...org, settings: sections, ...sections };
  }

  async findBySlug(slug: string) {
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  async create(dto: CreateOrganizationDto, userId: string) {
    const existing = await this.prisma.organization.findUnique({ where: { slug: dto.slug } });
    if (existing) throw new BadRequestException('Organization slug is already taken');

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: dto });
      await tx.organizationMember.create({
        data: { organizationId: org.id, userId, role: OrgRole.OWNER },
      });
      return org;
    });
  }

  async update(id: string, dto: UpdateOrganizationDto) {
    const current = await this.prisma.organization.findUnique({ where: { id }, select: { settings: true } });
    if (!current) throw new NotFoundException('Organization not found');

    const { settings, ldap, saml, notifications, security, features, ...scalar } = dto;
    const merged: SettingsBlob = { ...((current.settings ?? {}) as SettingsBlob), ...(settings ?? {}) };

    const incoming: Partial<Record<Section, Record<string, unknown> | undefined>> = {
      ldap,
      saml,
      notifications,
      security,
      features: features ? validateFeatures(features) : undefined,
    };
    for (const section of SECTIONS) {
      const patch = incoming[section];
      if (!patch) continue;
      const previous = (merged[section] as Record<string, unknown> | undefined) ?? {};
      const next: Record<string, unknown> = { ...previous, ...patch };
      for (const field of SECRET_FIELDS[section]) {
        const value = patch[field];
        if (typeof value === 'string' && value.length > 0) next[field] = EncryptionUtil.encrypt(value, this.encKey);
        else next[field] = previous[field]; // blank means "keep existing"
        if (next[field] === undefined) delete next[field];
      }
      merged[section] = next;
    }

    const cleaned = Object.fromEntries(
      Object.entries(scalar).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v === '' ? null : v]),
    );

    const org = await this.prisma.organization.update({
      where: { id },
      data: { ...cleaned, settings: merged as Prisma.InputJsonValue },
    });
    const sections = this.presentSettings(org.settings);
    return { ...org, settings: sections, ...sections };
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.organization.delete({ where: { id } });
    return { message: 'Organization deleted' };
  }

  async getMembers(orgId: string, pagination: PaginationDto) {
    const [items, total] = await Promise.all([
      this.prisma.organizationMember.findMany({
        where: { organizationId: orgId },
        include: {
          user: {
            select: {
              id: true, email: true, username: true,
              firstName: true, lastName: true, avatarUrl: true,
              lastLoginAt: true, isActive: true, mfaEnabled: true,
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.organizationMember.count({ where: { organizationId: orgId } }),
    ]);
    return paginate(items, total, pagination);
  }

  async inviteMember(orgId: string, dto: InviteMemberDto, actor?: Actor) {
    await this.assertMayAssign(orgId, actor, dto.role, null);
    let userId = dto.userId;
    if (!userId && dto.email) {
      const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() }, select: { id: true } });
      if (!user) throw new NotFoundException(`No user account exists for ${dto.email}. Create the user first, then invite them.`);
      userId = user.id;
    }
    if (!userId) throw new BadRequestException('userId or email is required');

    const existing = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
    });
    if (existing) throw new BadRequestException('User is already a member');

    return this.prisma.organizationMember.create({
      data: { organizationId: orgId, userId, role: dto.role },
      include: { user: { select: { id: true, email: true, username: true } } },
    });
  }

  async removeMember(orgId: string, userId: string, actor?: Actor) {
    const target = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: orgId, userId } }, select: { role: true } });
    if (target) await this.assertMayAssign(orgId, actor, null, target.role);
    await this.assertNotLastOwner(orgId, userId);
    await this.prisma.organizationMember.deleteMany({
      where: { organizationId: orgId, userId },
    });
    return { message: 'Member removed' };
  }

  async updateMemberRole(orgId: string, userId: string, role: OrgRole, actor?: Actor) {
    const target = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: orgId, userId } }, select: { role: true } });
    if (!target) throw new NotFoundException('Member not found');
    await this.assertMayAssign(orgId, actor, role, target.role);
    if (target.role === OrgRole.OWNER && role !== OrgRole.OWNER) await this.assertNotLastOwner(orgId, userId);
    return this.prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      data: { role },
    });
  }

  /**
   * Only owners hand out or take away OWNER and ADMIN, so an admin cannot raise themselves or others
   * above their own level. Super admins may do anything.
   */
  private async assertMayAssign(orgId: string, actor: Actor | undefined, newRole: OrgRole | null, currentRole: OrgRole | null) {
    if (!actor || actor.isSuperAdmin) return;
    const me = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: orgId, userId: actor.sub } }, select: { role: true } });
    if (me?.role === OrgRole.OWNER) return;
    const privileged = (r: OrgRole | null) => r === OrgRole.OWNER || r === OrgRole.ADMIN;
    if (privileged(newRole) || privileged(currentRole)) {
      throw new ForbiddenException('Only an owner can give, change or remove the Owner and Admin roles');
    }
  }

  /** An organization always keeps at least one owner. */
  private async assertNotLastOwner(orgId: string, userId: string) {
    const owners = await this.prisma.organizationMember.findMany({ where: { organizationId: orgId, role: OrgRole.OWNER, isActive: true }, select: { userId: true } });
    if (owners.length === 1 && owners[0].userId === userId) throw new BadRequestException('This is the last owner; make someone else owner first');
  }
}

type Actor = { sub: string; isSuperAdmin?: boolean };
