import { Injectable, NotFoundException, InternalServerErrorException, BadRequestException, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { AssetsService } from '../assets/assets.service';
import { CredentialsService } from '../assets/credentials.service';

const execFileAsync = promisify(execFile);

export interface IpmiSensor {
  name: string;
  value: string;
  unit: string;
  status: string;
  thresholds?: {
    lowerNonCritical?: string;
    lowerCritical?: string;
    upperNonCritical?: string;
    upperCritical?: string;
  };
}

export interface IpmiSelEntry {
  id: string;
  timestamp: string;
  channel: string;
  sensorType: string;
  sensorName: string;
  eventDescription: string;
  eventDirection: string;
}

interface IpmiTarget {
  host: string;
  username: string;
  password: string;
}

@Injectable()
export class IpmiService {
  private readonly logger = new Logger(IpmiService.name);

  constructor(
    private readonly assetsService: AssetsService,
    private readonly credentialsService: CredentialsService,
  ) {}

  private async getIpmiCredentials(assetId: string, orgId: string): Promise<IpmiTarget> {
    const asset = await this.assetsService.findOne(assetId, orgId);
    const credentials = await this.credentialsService.findByAsset(assetId);
    const ipmiCred = credentials.find((c) => c.type === 'IPMI') || credentials[0];

    if (!ipmiCred) throw new NotFoundException('No IPMI credentials found for asset');

    const host = asset.ipmiAddress || asset.ipAddress;
    if (!host) throw new BadRequestException('Asset has no IPMI/BMC or IP address configured');

    return {
      host,
      username: ipmiCred.username ?? '',
      password: await this.credentialsService.decryptPassword(ipmiCred.id),
    };
  }

  private async runIpmitool(target: IpmiTarget, args: string[]): Promise<string> {
    const fullArgs = ['-I', 'lanplus', '-H', target.host, '-U', target.username, '-P', target.password, ...args];
    try {
      const { stdout } = await execFileAsync('ipmitool', fullArgs, { timeout: 30000, windowsHide: true });
      return stdout.trim();
    } catch (err) {
      const e = err as { stderr?: string; message?: string; code?: string };
      const message = e.code === 'ENOENT'
        ? 'ipmitool is not installed on the server'
        : (e.stderr?.trim() || e.message || 'ipmitool command failed');
      this.logger.error(`ipmitool error for ${target.host}: ${message}`);
      throw new InternalServerErrorException(`IPMI command failed: ${message}`);
    }
  }

  async getStatus(assetId: string, orgId: string) {
    try {
      const [power, sensors] = await Promise.all([
        this.getPowerStatus(assetId, orgId),
        this.getSensors(assetId, orgId),
      ]);
      const tempSensor = sensors.find(
        (s) => s.name.toLowerCase().includes('inlet') || s.name.toLowerCase().includes('temp'),
      );
      const fanSensors = sensors.filter((s) => s.name.toLowerCase().includes('fan'));
      return {
        powerState: power.status === 'ON' ? 'on' : 'off',
        temperature: tempSensor ? (parseFloat(tempSensor.value) || undefined) : undefined,
        fanSpeeds: fanSensors.map((s) => parseFloat(s.value)).filter((v) => !isNaN(v)),
        lastUpdated: new Date().toISOString(),
      };
    } catch {
      return { powerState: 'unknown' as const, lastUpdated: new Date().toISOString() };
    }
  }

  async powerAction(assetId: string, orgId: string, action: string) {
    switch (action) {
      case 'power_on': return this.powerOn(assetId, orgId);
      case 'power_off': return this.powerOff(assetId, orgId);
      case 'power_cycle': return this.powerCycle(assetId, orgId);
      case 'reset': return this.powerReset(assetId, orgId);
      default: throw new BadRequestException(`Unknown IPMI action: ${action}`);
    }
  }

  async getPowerStatus(assetId: string, orgId: string): Promise<{ status: string; raw: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['power', 'status']);
    const status = output.toLowerCase().includes('on') ? 'ON' : 'OFF';
    return { status, raw: output };
  }

  async powerOn(assetId: string, orgId: string): Promise<{ success: boolean; message: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['power', 'on']);
    return { success: output.toLowerCase().includes('up'), message: output };
  }

  async powerOff(assetId: string, orgId: string): Promise<{ success: boolean; message: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['power', 'off']);
    return { success: true, message: output };
  }

  async powerCycle(assetId: string, orgId: string): Promise<{ success: boolean; message: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['power', 'cycle']);
    return { success: true, message: output };
  }

  async powerReset(assetId: string, orgId: string): Promise<{ success: boolean; message: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['power', 'reset']);
    return { success: true, message: output };
  }

  async getSensors(assetId: string, orgId: string): Promise<IpmiSensor[]> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['sdr', 'list', 'full']);

    return output
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => {
        const parts = line.split('|').map((p) => p.trim());
        return {
          name: parts[0] || '',
          value: parts[1] || 'N/A',
          unit: parts[1]?.split(' ')[1] || '',
          status: parts[2] || 'Unknown',
        };
      });
  }

  async getSelLog(assetId: string, orgId: string): Promise<IpmiSelEntry[]> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['sel', 'list']);

    return output
      .split('\n')
      .filter((line) => line.trim().length > 0 && !line.startsWith('SEL has'))
      .map((line) => {
        const parts = line.split('|').map((p) => p.trim());
        return {
          id: parts[0] || '',
          timestamp: parts[1] || '',
          channel: parts[2] || '',
          sensorType: parts[3] || '',
          sensorName: parts[4] || '',
          eventDescription: parts[5] || '',
          eventDirection: parts[6] || '',
        };
      });
  }

  async clearSel(assetId: string, orgId: string): Promise<{ success: boolean; message: string }> {
    const target = await this.getIpmiCredentials(assetId, orgId);
    const output = await this.runIpmitool(target, ['sel', 'clear']);
    return { success: output.toLowerCase().includes('cleared'), message: output };
  }
}
