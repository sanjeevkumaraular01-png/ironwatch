import { Injectable, NotFoundException, InternalServerErrorException, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import * as https from 'https';
import { AssetsService } from '../assets/assets.service';
import { CredentialsService } from '../assets/credentials.service';

export type RedfishPowerAction = 'On' | 'ForceOff' | 'GracefulShutdown' | 'ForceRestart' | 'GracefulRestart';

export function describeAxiosError(err: unknown, fallback: string): { status?: number; message: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: { message?: string } } | undefined;
    return { status: err.response?.status, message: data?.error?.message || err.message || fallback };
  }
  return { message: err instanceof Error ? err.message : fallback };
}

@Injectable()
export class RedfishService {
  private readonly logger = new Logger(RedfishService.name);

  constructor(
    private readonly assetsService: AssetsService,
    private readonly credentialsService: CredentialsService,
  ) {}

  private async buildClient(assetId: string, orgId: string): Promise<{ client: AxiosInstance; baseUrl: string }> {
    const asset = await this.assetsService.findOne(assetId, orgId);
    const credentials = await this.credentialsService.findByAsset(assetId);
    const cred = credentials.find((c) => c.type === 'REDFISH') || credentials.find((c) => c.type === 'IPMI') || credentials[0];

    if (!cred) throw new NotFoundException('No Redfish credentials found for asset');

    const host = asset.ipmiAddress || asset.ipAddress;
    if (!host) throw new NotFoundException('Asset has no BMC or IP address configured');

    const password = await this.credentialsService.decryptPassword(cred.id);
    const port = cred.port || 443;
    const protocol = port === 443 ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}:${port}/redfish/v1`;

    const client = axios.create({
      baseURL: baseUrl,
      auth: { username: cred.username ?? '', password },
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 15000,
      headers: { 'Content-Type': 'application/json' },
    });

    return { client, baseUrl };
  }

  private async redfishGet(assetId: string, orgId: string, path: string) {
    const { client } = await this.buildClient(assetId, orgId);
    try {
      const response = await client.get(path);
      return response.data;
    } catch (err) {
      const { status, message } = describeAxiosError(err, 'Redfish request failed');
      this.logger.error(`Redfish GET ${path} failed [${status ?? '-'}]: ${message}`);
      throw new InternalServerErrorException(`Redfish error: ${message}`);
    }
  }

  async getSystem(assetId: string, orgId: string) {
    const systems = await this.redfishGet(assetId, orgId, '/Systems');
    const members: { '@odata.id': string }[] = systems.Members || [];
    if (members.length === 0) return { Members: [] };

    const systemPath = members[0]['@odata.id'].replace('/redfish/v1', '');
    return this.redfishGet(assetId, orgId, systemPath);
  }

  async getChassis(assetId: string, orgId: string) {
    const chassis = await this.redfishGet(assetId, orgId, '/Chassis');
    const members: { '@odata.id': string }[] = chassis.Members || [];
    if (members.length === 0) return { Members: [] };

    const chassisPath = members[0]['@odata.id'].replace('/redfish/v1', '');
    return this.redfishGet(assetId, orgId, chassisPath);
  }

  async getManager(assetId: string, orgId: string) {
    const managers = await this.redfishGet(assetId, orgId, '/Managers');
    const members: { '@odata.id': string }[] = managers.Members || [];
    if (members.length === 0) return { Members: [] };

    const managerPath = members[0]['@odata.id'].replace('/redfish/v1', '');
    return this.redfishGet(assetId, orgId, managerPath);
  }

  async getSensors(assetId: string, orgId: string) {
    try {
      const thermal = await this.redfishGet(assetId, orgId, '/Chassis/1/Thermal');
      const power = await this.redfishGet(assetId, orgId, '/Chassis/1/Power');

      return {
        temperatures: thermal.Temperatures || [],
        fans: thermal.Fans || [],
        powerSupplies: power.PowerSupplies || [],
        powerControl: power.PowerControl || [],
        voltages: power.Voltages || [],
      };
    } catch {
      // Fallback: try generic chassis path
      const chassisData = await this.getChassis(assetId, orgId);
      return { raw: chassisData };
    }
  }

  async getEventLogs(assetId: string, orgId: string) {
    try {
      const log = await this.redfishGet(assetId, orgId, '/Managers/1/LogServices/Sel/Entries');
      return log.Members || log;
    } catch {
      const log = await this.redfishGet(assetId, orgId, '/Systems/1/LogServices/Log1/Entries');
      return log.Members || log;
    }
  }

  async powerAction(assetId: string, orgId: string, action: RedfishPowerAction) {
    const { client } = await this.buildClient(assetId, orgId);
    try {
      const response = await client.post('/Systems/1/Actions/ComputerSystem.Reset', {
        ResetType: action,
      });
      return { success: true, status: response.status, data: response.data };
    } catch (err) {
      const { message } = describeAxiosError(err, 'Redfish power action failed');
      throw new InternalServerErrorException(`Redfish power action failed: ${message}`);
    }
  }
}
