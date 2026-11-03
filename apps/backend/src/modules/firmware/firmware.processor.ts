import { Logger } from '@nestjs/common';
import { bmcHostOf } from '../../common/utils/bmc-host';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import axios, { AxiosInstance } from 'axios';
import * as https from 'https';
import { basename } from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { CredentialsService } from '../assets/credentials.service';
import { FirmwareService } from './firmware.service';

interface FlashJobData {
  updateId: string;
  assetId: string;
  orgId: string;
}

const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 20 * 60 * 1000;

@Processor('firmware')
export class FirmwareProcessor extends WorkerHost {
  private readonly logger = new Logger(FirmwareProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentialsService: CredentialsService,
    private readonly firmwareService: FirmwareService,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  async process(job: Job<FlashJobData>) {
    if (job.name !== 'flash') throw new Error(`Unknown firmware job "${job.name}"`);
    return this.flash(job);
  }

  async flash(job: Job<FlashJobData>) {
    const { updateId } = job.data;
    const update = await this.prisma.firmwareUpdate.findUnique({ where: { id: updateId }, include: { asset: true } });
    if (!update) {
      this.logger.warn(`Firmware update ${updateId} vanished before flashing`);
      return;
    }
    if (update.status !== 'RUNNING') {
      this.logger.log(`Firmware update ${updateId} is ${update.status}; skipping`);
      return;
    }

    try {
      const client = await this.buildRedfishClient(update.assetId, bmcHostOf(update.asset) ?? null);
      await this.firmwareService.setProgress(updateId, 10);

      const updateService = await client.get('/UpdateService');
      const simpleUpdate = updateService.data?.Actions?.['#UpdateService.SimpleUpdate'];
      if (!simpleUpdate?.target) {
        throw new Error('BMC does not expose UpdateService.SimpleUpdate');
      }

      const port = this.configService.get<number>('app.port', 4000);
      const publicBase = process.env.BACKEND_PUBLIC_URL || `http://${this.localAddress()}:${port}`;
      const imageUri = `${publicBase}/uploads/firmware/${basename(update.filePath)}`;

      const target = String(simpleUpdate.target).replace(/^\/redfish\/v1/, '');
      const resp = await client.post(target, { ImageURI: imageUri, TransferProtocol: 'HTTP' });
      await this.firmwareService.setProgress(updateId, 30);

      const taskUrl = (resp.headers?.location as string | undefined) ?? resp.data?.['@odata.id'];
      if (taskUrl) {
        await this.pollTask(client, String(taskUrl).replace(/^\/redfish\/v1/, ''), updateId);
      } else {
        await this.firmwareService.setProgress(updateId, 90);
      }

      await this.firmwareService.markCompleted(updateId);
      this.logger.log(`Firmware update ${updateId} completed on ${update.asset.hostname}`);
    } catch (err) {
      const msg = axios.isAxiosError(err)
        ? (err.response?.data as { error?: { message?: string } })?.error?.message || err.message
        : err instanceof Error ? err.message : String(err);
      this.logger.error(`Firmware update ${updateId} failed: ${msg}`);
      await this.firmwareService.markFailed(updateId, msg);
    }
  }

  private async buildRedfishClient(assetId: string, host: string | null): Promise<AxiosInstance> {
    if (!host) throw new Error('Asset has no BMC or IP address configured');
    const creds = await this.credentialsService.findByAsset(assetId);
    const cred = creds.find((c) => c.type === 'REDFISH') || creds.find((c) => c.type === 'IPMI');
    if (!cred) throw new Error('No Redfish credentials configured for asset; flashing requires the BMC UpdateService');

    const password = await this.credentialsService.decryptPassword(cred.id);
    const port = cred.port || 443;
    return axios.create({
      baseURL: `${port === 443 ? 'https' : 'http'}://${host}:${port}/redfish/v1`,
      auth: { username: cred.username ?? '', password },
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 30000,
      headers: { 'Content-Type': 'application/json' },
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
    });
  }

  private async pollTask(client: AxiosInstance, taskPath: string, updateId: string) {
    const started = Date.now();
    while (Date.now() - started < POLL_TIMEOUT_MS) {
      const task = await client.get(taskPath);
      const state = String(task.data?.TaskState ?? task.data?.TaskStatus ?? '').toLowerCase();
      const pct = Number(task.data?.PercentComplete);
      if (!isNaN(pct)) await this.firmwareService.setProgress(updateId, 30 + pct * 0.6);

      if (['completed', 'ok'].includes(state)) return;
      if (['exception', 'killed', 'cancelled', 'interrupted'].includes(state)) {
        const msgs = (task.data?.Messages as Array<{ Message?: string }> | undefined)?.map((m) => m.Message).filter(Boolean);
        throw new Error(msgs?.join('; ') || `BMC task ended in state ${state}`);
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
    throw new Error('Timed out waiting for BMC update task to finish');
  }

  private localAddress(): string {
    return process.env.BACKEND_HOST || 'localhost';
  }
}
