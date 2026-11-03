import { BadGatewayException, BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { bmcHostOf } from '../../common/utils/bmc-host';
import { Tracked } from '../../common/ops/ops-registry';
import { Interval } from '@nestjs/schedule';
import { BmcClientAccess } from '@prisma/client';
import axios, { AxiosInstance } from 'axios';
import { randomInt } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService } from '../assets/assets.service';
import { CredentialsService } from '../assets/credentials.service';
import { RedfishService, describeAxiosError } from '../redfish/redfish.service';

/** How long a customer's BMC login lives. Fixed on purpose. */
export const CLIENT_ACCESS_MINUTES = 5;
/** BMC role that may open the virtual console (iDRAC/iLO "Operator") */
const ROLE = 'Operator';
const RETRY_FAILED_MS = 60_000;

type R = Record<string, unknown>;

const LETTERS = 'abcdefghijkmnpqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const pick = (set: string) => set[randomInt(set.length)];

/** Short username BMCs accept (letters and digits, starts with a letter), e.g. "iwk3m9qz". */
export function tempUsername(): string {
  return `iw${Array.from({ length: 6 }, () => pick(LETTERS + DIGITS)).join('')}`;
}

/** 14-character password with upper, lower and digits only: every BMC's charset and length rules allow it. */
export function tempPassword(length = 14): string {
  const all = LETTERS + UPPER + DIGITS;
  const chars = [pick(LETTERS), pick(UPPER), pick(DIGITS), ...Array.from({ length: length - 3 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const rel = (uri: string) => uri.replace(/^\/redfish\/v1/, '');
const link = (v: unknown) => (v && typeof v === 'object' && typeof (v as R)['@odata.id'] === 'string' ? ((v as R)['@odata.id'] as string) : null);

@Injectable()
export class ClientAccessService {
  private readonly logger = new Logger(ClientAccessService.name);
  private readonly creating = new Map<string, Promise<unknown>>();
  private readonly lastAttempt = new Map<string, number>();
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly credentials: CredentialsService,
    private readonly redfish: RedfishService,
  ) {}

  list(assetId: string, orgId: string) {
    return this.assets.findOne(assetId, orgId).then(() =>
      this.prisma.bmcClientAccess.findMany({
        where: { assetId, organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, username: true, role: true, expiresAt: true, status: true, removedAt: true, lastError: true, createdAt: true, createdById: true },
      }),
    );
  }

  /**
   * Creates a user inside the server's BMC for a customer, valid for CLIENT_ACCESS_MINUTES. Any login
   * still open for this server is removed first, so there is never more than one.
   */
  create(assetId: string, orgId: string, userId: string) {
    if (this.creating.has(assetId)) throw new ConflictException('A client login for this server is being created already');
    const p = this.doCreate(assetId, orgId, userId).finally(() => this.creating.delete(assetId));
    this.creating.set(assetId, p);
    return p;
  }

  private async doCreate(assetId: string, orgId: string, userId: string) {
    const asset = await this.assets.findOne(assetId, orgId);
    const creds = await this.credentials.findByAsset(assetId);
    const cred = creds.find((c) => c.type === 'REDFISH');
    if (!cred) throw new BadRequestException('Add a Redfish credential with an administrator BMC account first (Credentials tab).');
    const host = bmcHostOf(asset);
    if (!host) throw new BadRequestException('This server has no BMC address');

    const open = await this.prisma.bmcClientAccess.findMany({ where: { assetId, status: { in: ['ACTIVE', 'REMOVE_FAILED'] } } });
    for (const old of open) await this.remove(old);

    const client = await this.redfish.openClient(assetId, orgId);
    const username = tempUsername();
    const password = tempPassword();

    let accountUri: string;
    let method: 'slot' | 'created';
    try {
      ({ accountUri, method } = await this.addAccount(client, username, password));
    } catch (err) {
      const { message } = describeAxiosError(err, String(err));
      throw new BadGatewayException(`The BMC did not create the user: ${message}`);
    }

    const row = await this.prisma.bmcClientAccess.create({
      data: {
        organizationId: orgId,
        assetId,
        createdById: userId,
        username,
        accountUri,
        method,
        role: ROLE,
        expiresAt: new Date(Date.now() + CLIENT_ACCESS_MINUTES * 60_000),
      },
    });
    this.logger.log(`Client login ${username} created on ${asset.hostname ?? host} until ${row.expiresAt.toISOString()}`);

    const port = cred.port && cred.port !== 443 ? `:${cred.port}` : '';
    return {
      id: row.id,
      username,
      password, // shown once, never stored
      role: ROLE,
      loginUrl: `https://${host}${port}`,
      expiresAt: row.expiresAt,
      minutes: CLIENT_ACCESS_MINUTES,
      viaAgent: !!asset.agentId,
    };
  }

  /** Dell iDRAC has 16 fixed account slots (fill an empty one); iLO, OpenBMC and others create accounts with POST. */
  private async addAccount(client: AxiosInstance, username: string, password: string): Promise<{ accountUri: string; method: 'slot' | 'created' }> {
    // Where the accounts live comes from the service root: /AccountService on most BMCs, but
    // /Managers/iDRAC.Embedded.1/AccountService on iDRAC7/8 (Redfish 1.4)
    const root = (await client.get('/')).data as R;
    const servicePath = rel(link(root.AccountService) ?? '/redfish/v1/AccountService');
    const service = (await client.get(servicePath)).data as R;
    const collection = rel(link(service.Accounts) ?? `/redfish/v1${servicePath}/Accounts`);
    const members = (((await client.get(collection)).data as R).Members as R[] | undefined) ?? [];
    const uris = members.map(link).filter((u): u is string => !!u);

    // Slot style: an account with an empty user name is a free slot (iDRAC keeps slot 1 reserved)
    let freeSlot: string | null = null;
    let slotStyle = false;
    for (const uri of uris) {
      const acc = (await client.get(rel(uri))).data as R;
      if (acc.UserName === '') {
        slotStyle = true;
        if (String(acc.Id) !== '1') {
          freeSlot = uri;
          break;
        }
      }
    }

    if (slotStyle) {
      if (!freeSlot) throw new Error('All user slots on this BMC are in use. Remove an unused BMC user, then try again.');
      try {
        await client.patch(rel(freeSlot), { UserName: username, Password: password, RoleId: ROLE, Enabled: true });
        const check = (await client.get(rel(freeSlot))).data as R;
        if (check.UserName !== username || check.Enabled === false) throw new Error('The BMC did not keep the new user');
      } catch (err) {
        // Never leave a half-made account behind
        await this.disableSlot(client, freeSlot).catch(() => undefined);
        throw err;
      }
      return { accountUri: freeSlot, method: 'slot' };
    }

    const res = await client.post(collection, { UserName: username, Password: password, RoleId: ROLE, Enabled: true });
    const location = typeof res.headers?.location === 'string' ? res.headers.location.replace(/^https?:\/\/[^/]+/, '') : null;
    const accountUri = link(res.data) ?? location;
    if (accountUri) return { accountUri, method: 'created' };
    // Some BMCs answer 204 without saying where: find the account by name
    for (const m of (((await client.get(collection)).data as R).Members as R[] | undefined) ?? []) {
      const uri = link(m);
      if (uri && ((await client.get(rel(uri))).data as R).UserName === username) return { accountUri: uri, method: 'created' };
    }
    throw new Error('The BMC accepted the user but did not list it');
  }

  /** Takes a slot account out of use: new random password, disabled, no role, empty name. Disabling is what counts. */
  private async disableSlot(client: AxiosInstance, uri: string) {
    await client.patch(rel(uri), { Password: tempPassword() }).catch(() => undefined);
    await client.patch(rel(uri), { Enabled: false });
    await client.patch(rel(uri), { RoleId: 'None' }).catch(() => undefined);
    await client.patch(rel(uri), { UserName: '' }).catch(() => undefined);
  }

  /** Removes the BMC user and ends its Redfish sessions. Records the outcome; never throws. */
  async remove(row: BmcClientAccess): Promise<boolean> {
    this.lastAttempt.set(row.id, Date.now());
    try {
      const client = await this.redfish.openClient(row.assetId, row.organizationId);
      if (row.method === 'slot') {
        const current = (await client.get(rel(row.accountUri))).data as R;
        // The slot may have been reused by someone else since; only touch it while it still holds our user
        if (current.UserName === row.username) await this.disableSlot(client, row.accountUri);
      } else {
        try {
          await client.delete(rel(row.accountUri));
        } catch (err) {
          const status = axios.isAxiosError(err) ? err.response?.status : undefined;
          if (status !== 404) {
            await client.patch(rel(row.accountUri), { Password: tempPassword() }).catch(() => undefined);
            await client.patch(rel(row.accountUri), { Enabled: false });
          }
        }
      }
      await this.endSessions(client, row.username);
      await this.prisma.bmcClientAccess.update({ where: { id: row.id }, data: { status: 'REMOVED', removedAt: new Date(), lastError: null } });
      this.logger.log(`Client login ${row.username} removed from the BMC of ${row.assetId}`);
      return true;
    } catch (err) {
      const message = describeAxiosError(err, String(err)).message.slice(0, 500);
      await this.prisma.bmcClientAccess.update({ where: { id: row.id }, data: { status: 'REMOVE_FAILED', lastError: message } }).catch(() => undefined);
      this.logger.warn(`Client login ${row.username} on ${row.assetId} could not be removed yet: ${message}`);
      return false;
    }
  }

  /** Logs the user out of open Redfish sessions (best effort; older BMCs list only Redfish sessions). */
  private async endSessions(client: AxiosInstance, username: string) {
    try {
      const sessions = (((await client.get('/SessionService/Sessions')).data as R).Members as R[] | undefined) ?? [];
      for (const s of sessions) {
        const uri = link(s);
        if (!uri) continue;
        const detail = (await client.get(rel(uri)).catch(() => null))?.data as R | undefined;
        if (detail?.UserName === username) await client.delete(rel(uri)).catch(() => undefined);
      }
    } catch {
      // no session service: the disabled account cannot log in again anyway
    }
  }

  /** Ends a client login before its time. */
  async revoke(assetId: string, accessId: string, orgId: string) {
    await this.assets.findOne(assetId, orgId);
    const row = await this.prisma.bmcClientAccess.findFirst({ where: { id: accessId, assetId, organizationId: orgId } });
    if (!row) throw new NotFoundException('Client login not found');
    if (row.status === 'REMOVED') return { removed: true };
    const removed = await this.remove(row);
    if (!removed) throw new BadGatewayException('The BMC did not remove the user yet; IronWatch keeps trying every minute.');
    return { removed: true };
  }

  /** Every 15 s: remove expired client logins; retry failed removals once a minute. */
  @Interval(15_000)
  @Tracked('Temporary BMC logins: end expired', 'every 15 s')
  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const now = Date.now();
      const due = await this.prisma.bmcClientAccess.findMany({
        where: { OR: [{ status: 'ACTIVE', expiresAt: { lte: new Date(now) } }, { status: 'REMOVE_FAILED' }] },
        take: 50,
      });
      for (const row of due) {
        if (row.status === 'REMOVE_FAILED' && now - (this.lastAttempt.get(row.id) ?? 0) < RETRY_FAILED_MS) continue;
        await this.remove(row);
      }
    } catch (err) {
      this.logger.warn(`Client login sweep failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.sweeping = false;
    }
  }
}
