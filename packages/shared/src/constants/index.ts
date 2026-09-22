export const API_VERSION = 'v1';

export const DEFAULT_PAGINATION = {
  page: 1,
  limit: 20,
};

export const MAX_UPLOAD_SIZE_MB = 500;
export const SUPPORTED_FIRMWARE_TYPES = ['.bin', '.hex', '.img', '.rom', '.fw'];
export const SUPPORTED_MEDIA_TYPES = ['.iso', '.img'];

export const REDFISH_ENDPOINTS = {
  ROOT: '/redfish/v1',
  SYSTEMS: '/redfish/v1/Systems',
  CHASSIS: '/redfish/v1/Chassis',
  MANAGERS: '/redfish/v1/Managers',
  ACCOUNT_SERVICE: '/redfish/v1/AccountService',
  SESSION_SERVICE: '/redfish/v1/SessionService',
  EVENT_SERVICE: '/redfish/v1/EventService',
  UPDATE_SERVICE: '/redfish/v1/UpdateService',
  TASK_SERVICE: '/redfish/v1/TaskService',
};

export const IPMI_POWER_COMMANDS = {
  STATUS: 'status',
  ON: 'on',
  OFF: 'off',
  CYCLE: 'cycle',
  RESET: 'reset',
  SOFT: 'soft',
};

export const METRIC_UNITS: Record<string, string> = {
  CPU_TEMP: '°C',
  INLET_TEMP: '°C',
  EXHAUST_TEMP: '°C',
  AMBIENT_TEMP: '°C',
  FAN_SPEED: 'RPM',
  VOLTAGE_12V: 'V',
  VOLTAGE_5V: 'V',
  VOLTAGE_3V3: 'V',
  POWER_USAGE: 'W',
  CPU_USAGE: '%',
  MEMORY_USAGE: '%',
  DISK_USAGE: '%',
  NETWORK_IN: 'Mbps',
  NETWORK_OUT: 'Mbps',
  SYSTEM_WATTS: 'W',
};

export const ASSET_TYPE_LABELS: Record<string, string> = {
  SERVER: 'Server',
  BMC: 'BMC',
  OPENBMC: 'OpenBMC',
  IDRAC: 'iDRAC',
  ILO: 'iLO',
  VMWARE_HOST: 'VMware ESXi',
  PROXMOX_NODE: 'Proxmox Node',
  STORAGE: 'Storage',
  SWITCH: 'Network Switch',
  PDU: 'PDU',
  UPS: 'UPS',
  UNKNOWN: 'Unknown',
};

export const STATUS_LABELS: Record<string, string> = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  DEGRADED: 'Degraded',
  CRITICAL: 'Critical',
  MAINTENANCE: 'Maintenance',
  UNKNOWN: 'Unknown',
};

export const SEVERITY_LABELS: Record<string, string> = {
  INFO: 'Info',
  WARNING: 'Warning',
  ERROR: 'Error',
  CRITICAL: 'Critical',
};

export const QUEUE_NAMES = {
  DISCOVERY: 'discovery',
  MONITORING: 'monitoring',
  FIRMWARE: 'firmware',
  ALERTS: 'alerts',
  NOTIFICATIONS: 'notifications',
} as const;

export const WS_EVENTS = {
  ASSET_UPDATE: 'asset:update',
  ASSET_STATUS: 'asset:status',
  ALERT_NEW: 'alert:new',
  ALERT_RESOLVED: 'alert:resolved',
  DISCOVERY_PROGRESS: 'discovery:progress',
  FIRMWARE_UPDATE: 'firmware:update',
  METRIC_UPDATE: 'metric:update',
  SEL_EVENT: 'sel:event',
} as const;
