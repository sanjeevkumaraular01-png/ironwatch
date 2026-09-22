export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  message?: string;
  meta?: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
  timestamp: string;
}

export interface ApiErrorResponse {
  success: false;
  statusCode: number;
  message: string;
  errors?: string[];
  path: string;
  timestamp: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export enum AlertSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL',
}

export enum AlertStatus {
  OPEN = 'OPEN',
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  RESOLVED = 'RESOLVED',
  SUPPRESSED = 'SUPPRESSED',
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  assetId: string;
  severity: AlertSeverity;
  message: string;
  value: number | null;
  threshold: number | null;
  status: AlertStatus;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  rule?: { name: string };
  asset?: { hostname: string | null; ipAddress: string | null };
}

export enum FirmwareStatus {
  PENDING = 'PENDING',
  UPLOADING = 'UPLOADING',
  VALIDATING = 'VALIDATING',
  SCHEDULED = 'SCHEDULED',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  ROLLED_BACK = 'ROLLED_BACK',
  CANCELLED = 'CANCELLED',
}

export enum JobStatus {
  PENDING = 'PENDING',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

export interface DiscoveryJob {
  id: string;
  name: string;
  cidrRange: string;
  protocols: string[];
  status: JobStatus;
  totalHosts: number | null;
  discoveredHosts: number | null;
  lastRunAt: string | null;
  createdAt: string;
}
