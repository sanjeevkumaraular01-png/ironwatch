export enum AssetType {
  SERVER = 'SERVER',
  BMC = 'BMC',
  OPENBMC = 'OPENBMC',
  IDRAC = 'IDRAC',
  ILO = 'ILO',
  VMWARE_HOST = 'VMWARE_HOST',
  PROXMOX_NODE = 'PROXMOX_NODE',
  STORAGE = 'STORAGE',
  SWITCH = 'SWITCH',
  PDU = 'PDU',
  UPS = 'UPS',
  UNKNOWN = 'UNKNOWN',
}

export enum AssetStatus {
  ONLINE = 'ONLINE',
  OFFLINE = 'OFFLINE',
  MAINTENANCE = 'MAINTENANCE',
  DEGRADED = 'DEGRADED',
  CRITICAL = 'CRITICAL',
  UNKNOWN = 'UNKNOWN',
}

export enum CredentialType {
  IPMI = 'IPMI',
  SSH = 'SSH',
  REDFISH = 'REDFISH',
  SNMP_V1 = 'SNMP_V1',
  SNMP_V2C = 'SNMP_V2C',
  SNMP_V3 = 'SNMP_V3',
  VMWARE = 'VMWARE',
  PROXMOX = 'PROXMOX',
  API_KEY = 'API_KEY',
}

export interface Asset {
  id: string;
  organizationId: string;
  hostname: string | null;
  ipAddress: string | null;
  ipmiAddress: string | null;
  macAddress: string | null;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  firmwareVersion: string | null;
  assetType: AssetType;
  status: AssetStatus;
  location: string | null;
  datacenter: string | null;
  rack: string | null;
  rackUnit: string | null;
  tags: string[];
  managementUrl: string | null;
  lastSeenAt: string | null;
  discoveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetStats {
  total: number;
  byStatus: Record<string, number>;
  byType: Record<string, number>;
}

export interface MetricReading {
  id: string;
  assetId: string;
  metricType: MetricType;
  name: string | null;
  value: number;
  unit: string | null;
  timestamp: string;
}

export enum MetricType {
  CPU_TEMP = 'CPU_TEMP',
  INLET_TEMP = 'INLET_TEMP',
  EXHAUST_TEMP = 'EXHAUST_TEMP',
  AMBIENT_TEMP = 'AMBIENT_TEMP',
  FAN_SPEED = 'FAN_SPEED',
  VOLTAGE_12V = 'VOLTAGE_12V',
  VOLTAGE_5V = 'VOLTAGE_5V',
  VOLTAGE_3V3 = 'VOLTAGE_3V3',
  POWER_USAGE = 'POWER_USAGE',
  CPU_USAGE = 'CPU_USAGE',
  MEMORY_USAGE = 'MEMORY_USAGE',
  DISK_USAGE = 'DISK_USAGE',
  NETWORK_IN = 'NETWORK_IN',
  NETWORK_OUT = 'NETWORK_OUT',
  SYSTEM_WATTS = 'SYSTEM_WATTS',
}

export interface IpmiSensor {
  name: string;
  value: string;
  unit: string;
  status: string;
}

export interface IpmiSelEntry {
  id: string;
  timestamp: string;
  event: string;
  severity: string;
}
