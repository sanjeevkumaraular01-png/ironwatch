import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

@Injectable()
export class MetricsService implements OnModuleInit {
  private readonly logger = new Logger(MetricsService.name);
  private readonly registry: Registry;

  // HTTP metrics
  private readonly httpRequestsTotal: Counter<string>;
  private readonly httpRequestDuration: Histogram<string>;
  private readonly httpActiveRequests: Gauge<string>;

  // Business metrics
  private readonly assetCount: Gauge<string>;
  private readonly activeAlertsTotal: Gauge<string>;
  private readonly activeKvmSessions: Gauge<string>;
  private readonly discoveryJobsRunning: Gauge<string>;
  private readonly firmwareUpdatesInProgress: Gauge<string>;

  constructor() {
    this.registry = new Registry();

    collectDefaultMetrics({ register: this.registry, prefix: 'nexusbmc_' });

    this.httpRequestsTotal = new Counter({
      name: 'nexusbmc_http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'path', 'status_code'],
      registers: [this.registry],
    });

    this.httpRequestDuration = new Histogram({
      name: 'nexusbmc_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'path', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    this.httpActiveRequests = new Gauge({
      name: 'nexusbmc_http_active_requests',
      help: 'Number of currently active HTTP requests',
      registers: [this.registry],
    });

    this.assetCount = new Gauge({
      name: 'nexusbmc_asset_count',
      help: 'Total number of registered assets',
      labelNames: ['org_id', 'status', 'asset_type'],
      registers: [this.registry],
    });

    this.activeAlertsTotal = new Gauge({
      name: 'nexusbmc_active_alerts_total',
      help: 'Total number of active alerts',
      labelNames: ['org_id', 'severity'],
      registers: [this.registry],
    });

    this.activeKvmSessions = new Gauge({
      name: 'nexusbmc_active_kvm_sessions',
      help: 'Number of active KVM sessions',
      registers: [this.registry],
    });

    this.discoveryJobsRunning = new Gauge({
      name: 'nexusbmc_discovery_jobs_running',
      help: 'Number of currently running discovery jobs',
      registers: [this.registry],
    });

    this.firmwareUpdatesInProgress = new Gauge({
      name: 'nexusbmc_firmware_updates_in_progress',
      help: 'Number of firmware updates currently in progress',
      registers: [this.registry],
    });
  }

  onModuleInit() {
    this.logger.log('Prometheus metrics initialized');
  }

  recordHttpRequest(method: string, path: string, statusCode: number, durationMs: number) {
    const labels = { method, path, status_code: String(statusCode) };
    this.httpRequestsTotal.inc(labels);
    this.httpRequestDuration.observe(labels, durationMs / 1000);
  }

  incrementActiveRequests() {
    this.httpActiveRequests.inc();
  }

  decrementActiveRequests() {
    this.httpActiveRequests.dec();
  }

  setAssetCount(orgId: string, status: string, assetType: string, count: number) {
    this.assetCount.set({ org_id: orgId, status, asset_type: assetType }, count);
  }

  setActiveAlerts(orgId: string, severity: string, count: number) {
    this.activeAlertsTotal.set({ org_id: orgId, severity }, count);
  }

  setActiveKvmSessions(count: number) {
    this.activeKvmSessions.set(count);
  }

  setDiscoveryJobsRunning(count: number) {
    this.discoveryJobsRunning.set(count);
  }

  setFirmwareUpdatesInProgress(count: number) {
    this.firmwareUpdatesInProgress.set(count);
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }
}
