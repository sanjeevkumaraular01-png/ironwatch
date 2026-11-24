'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import * as Tabs from '@radix-ui/react-tabs';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  useAlerts,
  useAlertRules,
  useAlertChannels,
  useAcknowledgeAlert,
  useResolveAlert,
  useCreateAlertRule,
  useDeleteAlertRule,
  useUpdateAlertRule,
  useDeleteAlertChannel,
  useTestAlertChannel,
  type AlertChannel,
  type ChannelType,
  type AlertFilters,
  type AlertSeverity,
} from '@/hooks/use-alerts';
import { ChannelDialog } from '@/components/alerts/channel-dialog';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import {
  Bell,
  CheckCheck,
  X,
  Plus,
  Trash2,
  Mail,
  Webhook,
  Slack,
  Loader2,
  Settings,
  Send,
  MessageCircle,
  Zap,
  BellOff,
  Check,
} from 'lucide-react';

const SEVERITIES: AlertSeverity[] = ['INFO', 'WARNING', 'ERROR', 'CRITICAL'];

// Sensor readings the collector stores (Redfish and IPMI), with the unit a threshold is in
const METRICS: { value: string; label: string }[] = [
  { value: 'CPU_TEMP', label: 'CPU temperature (°C)' },
  { value: 'INLET_TEMP', label: 'Inlet temperature (°C)' },
  { value: 'EXHAUST_TEMP', label: 'Exhaust temperature (°C)' },
  { value: 'AMBIENT_TEMP', label: 'Ambient temperature (°C)' },
  { value: 'FAN_SPEED', label: 'Fan speed (RPM)' },
  { value: 'POWER_USAGE', label: 'Power draw (W)' },
  { value: 'VOLTAGE_12V', label: '12 V rail (V)' },
  { value: 'VOLTAGE_5V', label: '5 V rail (V)' },
  { value: 'VOLTAGE_3V3', label: '3.3 V rail (V)' },
  { value: 'BATTERY_VOLTAGE', label: 'CMOS battery (V)' },
  { value: 'CPU_USAGE', label: 'CPU usage (%)' },
  { value: 'MEMORY_USAGE', label: 'Memory usage (%)' },
  { value: 'DISK_USAGE', label: 'Disk usage (%)' },
];
const METRIC_LABEL = Object.fromEntries(METRICS.map((m) => [m.value, m.label]));
const OPERATOR_SYMBOL: Record<string, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', ne: '≠' };

const ruleSchema = z
  .object({
    kind: z.enum(['metric', 'offline', 'degraded']),
    name: z.string().min(1, 'Name is required'),
    metric: z.string().optional(),
    operator: z.enum(['gt', 'lt', 'gte', 'lte', 'eq', 'ne']),
    threshold: z.coerce.number().optional(),
    severity: z.enum(['INFO', 'WARNING', 'ERROR', 'CRITICAL']),
    enabled: z.boolean().default(true),
    description: z.string().optional(),
    channels: z.array(z.string()).default([]),
    /** Offline rules: minutes without an answer before the alert fires */
    offlineMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  })
  .refine((d) => d.kind !== 'metric' || !!d.metric, { message: 'Choose a sensor', path: ['metric'] })
  .refine((d) => d.kind !== 'metric' || (d.threshold !== undefined && !Number.isNaN(d.threshold)), {
    message: 'Threshold is required',
    path: ['threshold'],
  });
type RuleFormData = z.infer<typeof ruleSchema>;

function describeRule(rule: { condition?: string; metric: string; operator: string; threshold: number; windowMinutes?: number }) {
  if (rule.condition === 'OFFLINE') return `Server unreachable for ${rule.windowMinutes ?? 5}+ minutes`;
  if (rule.condition === 'STATUS_CHANGE') return 'Server health turns degraded or critical';
  const metric = METRIC_LABEL[rule.metric] ?? rule.metric;
  return `${metric} ${OPERATOR_SYMBOL[rule.operator] ?? rule.operator} ${rule.threshold}`;
}

const CHANNEL_ICON: Partial<Record<ChannelType, typeof Mail>> = { EMAIL: Mail, SLACK: Slack, TELEGRAM: Send, WHATSAPP: MessageCircle };

/** Who a channel reaches, from its non-secret settings. */
function channelTarget(c: AlertChannel): string {
  const cfg = c.config ?? {};
  if (c.type === 'EMAIL') return cfg.to ?? cfg.email ?? '';
  if (c.type === 'TELEGRAM') return cfg.chatId ? `Chat ${cfg.chatId}` : '';
  if (c.type === 'WHATSAPP') return [cfg.to, cfg.provider === 'twilio' ? 'via Twilio' : 'via Meta'].filter(Boolean).join(' · ');
  if (c.type === 'WEBHOOK') return cfg.url ?? '';
  return '';
}

export default function AlertsPage() {
  const [activeTab, setActiveTab] = useState('open');
  const [severityFilter, setSeverityFilter] = useState<AlertSeverity | ''>('');
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [channelDialogOpen, setChannelDialogOpen] = useState(false);
  const [page, setPage] = useState(1);

  const filters: AlertFilters = {
    status: activeTab === 'open' ? 'OPEN' : activeTab === 'acked' ? 'ACKNOWLEDGED' : undefined,
    severity: severityFilter || undefined,
    page,
    limit: 25,
  };

  const { data: alertsData, isLoading } = useAlerts(filters);
  const { data: rulesData } = useAlertRules();
  const { data: channelsData } = useAlertChannels();
  const acknowledge = useAcknowledgeAlert();
  const resolve = useResolveAlert();
  const createRule = useCreateAlertRule();
  const deleteRule = useDeleteAlertRule();
  const updateRule = useUpdateAlertRule();
  const deleteChannel = useDeleteAlertChannel();
  const testChannel = useTestAlertChannel();

  const alerts = alertsData?.items ?? [];
  const rules = rulesData?.items ?? [];
  const channels = channelsData?.items ?? [];

  const ruleForm = useForm<z.input<typeof ruleSchema>, unknown, RuleFormData>({
    resolver: zodResolver(ruleSchema),
    defaultValues: { kind: 'metric', operator: 'gt', severity: 'WARNING', enabled: true, channels: [], offlineMinutes: 15 },
  });
  const ruleKind = ruleForm.watch('kind');
  const selectedChannels = ruleForm.watch('channels') ?? [];

  const [testingId, setTestingId] = useState<string | null>(null);
  const sendTest = (channel: AlertChannel) => {
    setTestingId(channel.id);
    testChannel.mutate(channel.id, {
      onSuccess: (r) => (r.success ? toast.success(r.message) : toast.error(`Test failed: ${r.message}`, { duration: 10_000 })),
      onSettled: () => setTestingId(null),
    });
  };

  const handleCreateRule = async (data: RuleFormData) => {
    const common = {
      name: data.name,
      description: data.description || undefined,
      severity: data.severity,
      enabled: data.enabled,
      channels: data.channels,
    };
    const payload =
      data.kind === 'metric'
        ? { ...common, metric: data.metric, operator: data.operator, threshold: data.threshold }
        : data.kind === 'offline'
          ? { ...common, condition: 'OFFLINE' as const, windowMinutes: data.offlineMinutes ?? 15 }
          : { ...common, condition: 'STATUS_CHANGE' as const };
    try {
      await createRule.mutateAsync(payload);
      toast.success('Alert rule created');
      setRuleDialogOpen(false);
      ruleForm.reset();
    } catch {
      toast.error('Failed to create rule');
    }
  };

  const handleAck = async (id: string) => {
    try {
      await acknowledge.mutateAsync(id);
      toast.success('Alert acknowledged');
    } catch {
      toast.error('Failed to acknowledge');
    }
  };

  const handleResolve = async (id: string) => {
    try {
      await resolve.mutateAsync(id);
      toast.success('Alert resolved');
    } catch {
      toast.error('Failed to resolve');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Alerts</h1>
        <p className="text-sm text-muted-foreground">Monitor and manage infrastructure alerts</p>
      </div>

      <Tabs.Root value={activeTab} onValueChange={(v) => { setActiveTab(v); setPage(1); }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs.List className="flex max-w-full overflow-x-auto rounded-lg border border-border bg-muted p-1">
            {[
              { value: 'open', label: 'Open' },
              { value: 'acked', label: 'Acknowledged' },
              { value: 'all', label: 'All Alerts' },
              { value: 'rules', label: 'Rules' },
              { value: 'channels', label: 'Channels' },
            ].map(({ value, label }) => (
              <Tabs.Trigger
                key={value}
                value={value}
                className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          {(activeTab === 'open' || activeTab === 'acked' || activeTab === 'all') && (
            <div className="flex flex-wrap gap-2">
              {SEVERITIES.map((sev) => (
                <button
                  key={sev}
                  onClick={() => setSeverityFilter(sev === severityFilter ? '' : sev)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    severityFilter === sev ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-accent'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Open / Acked / All */}
        {['open', 'acked', 'all'].map((tab) => (
          <Tabs.Content key={tab} value={tab} className="mt-5">
            {isLoading ? (
              <PageLoader />
            ) : alerts.length === 0 ? (
              <EmptyState
                icon={Bell}
                title={`No ${tab === 'open' ? 'open' : tab === 'acked' ? 'acknowledged' : ''} alerts`}
                description="All systems are operating normally."
              />
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <ul className="divide-y divide-border md:hidden">
                  {alerts.map((alert) => (
                    <li key={alert.id} className="space-y-2 px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <SeverityBadge severity={alert.severity} />
                        <span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(alert.createdAt), { addSuffix: true })}</span>
                      </div>
                      <div className="text-sm font-medium text-foreground">
                        {alert.assetHostname || '—'} <span className="font-normal text-muted-foreground">· {alert.ruleName}</span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {alert.message}
                        {alert.value != null && <span className="ml-1 font-mono text-foreground">{String(alert.value)}</span>}
                      </p>
                      {alert.status !== 'RESOLVED' && (
                        <div className="flex gap-2">
                          {alert.status === 'OPEN' && (
                            <button onClick={() => handleAck(alert.id)} disabled={acknowledge.isPending} className="flex flex-1 items-center justify-center gap-1 rounded-md border border-border px-3 py-2 text-xs text-foreground">
                              <CheckCheck className="h-3.5 w-3.5" /> Acknowledge
                            </button>
                          )}
                          <button onClick={() => handleResolve(alert.id)} disabled={resolve.isPending} className="flex flex-1 items-center justify-center gap-1 rounded-md bg-green-500/10 px-3 py-2 text-xs text-green-600 dark:text-green-400">
                            <X className="h-3.5 w-3.5" /> Resolve
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                <table className="hidden w-full text-sm md:table">
                  <thead>
                    <tr className="border-b border-border bg-muted/40">
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Severity</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Asset</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Rule</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Message</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Value</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Time</th>
                      <th className="px-4 py-3 text-right font-medium text-muted-foreground">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {alerts.map((alert) => (
                      <tr key={alert.id} className="hover:bg-accent/30 transition-colors">
                        <td className="px-4 py-3"><SeverityBadge severity={alert.severity} /></td>
                        <td className="px-4 py-3 font-medium text-foreground">{alert.assetHostname || '—'}</td>
                        <td className="px-4 py-3 text-muted-foreground">{alert.ruleName}</td>
                        <td className="px-4 py-3 max-w-xs truncate text-muted-foreground">{alert.message}</td>
                        <td className="px-4 py-3 font-mono text-foreground">
                          {alert.value != null ? String(alert.value) : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(alert.createdAt), { addSuffix: true })}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {alert.status === 'OPEN' && (
                              <button
                                onClick={() => handleAck(alert.id)}
                                disabled={acknowledge.isPending}
                                className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-accent transition-colors"
                                title="Acknowledge"
                              >
                                <CheckCheck className="h-3.5 w-3.5" />
                                Ack
                              </button>
                            )}
                            {alert.status !== 'RESOLVED' && (
                              <button
                                onClick={() => handleResolve(alert.id)}
                                disabled={resolve.isPending}
                                className="flex items-center gap-1 rounded-md bg-green-500/10 px-2.5 py-1 text-xs text-green-600 dark:text-green-400 hover:bg-green-500/20 transition-colors"
                                title="Resolve"
                              >
                                <X className="h-3.5 w-3.5" />
                                Resolve
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Tabs.Content>
        ))}

        {/* Rules */}
        <Tabs.Content value="rules" className="mt-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Alert Rules ({rules.length})</h2>
            <Dialog.Root open={ruleDialogOpen} onOpenChange={setRuleDialogOpen}>
              <Dialog.Trigger asChild>
                <button className="flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                  <Plus className="h-4 w-4" />
                  New Rule
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-6 shadow-xl">
                  <div className="mb-5 flex items-center justify-between">
                    <Dialog.Title className="text-lg font-semibold">Create Alert Rule</Dialog.Title>
                    <Dialog.Close asChild>
                      <button className="rounded-md p-1 text-muted-foreground hover:bg-accent"><X className="h-4 w-4" /></button>
                    </Dialog.Close>
                  </div>
                  <form onSubmit={ruleForm.handleSubmit(handleCreateRule)} className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label htmlFor="rule-name" className="text-sm font-medium text-foreground">Rule Name</label>
                        <input id="rule-name" {...ruleForm.register('name')} placeholder={ruleKind === 'offline' ? 'Server Offline' : 'High CPU Temperature'} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary" />
                        {ruleForm.formState.errors.name && <p className="text-xs text-red-500">{ruleForm.formState.errors.name.message}</p>}
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="rule-kind" className="text-sm font-medium text-foreground">Alert when</label>
                        <select id="rule-kind" {...ruleForm.register('kind')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none">
                          <option value="metric">A sensor crosses a threshold</option>
                          <option value="offline">A server goes offline</option>
                          <option value="degraded">Server health is degraded or critical</option>
                        </select>
                      </div>
                    </div>
                    {ruleKind === 'metric' && (
                      <div className="grid grid-cols-3 gap-4">
                        <div className="space-y-1.5">
                          <label htmlFor="rule-metric" className="text-sm font-medium text-foreground">Sensor</label>
                          <select id="rule-metric" {...ruleForm.register('metric')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none">
                            <option value="">Choose…</option>
                            {METRICS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                          </select>
                          {ruleForm.formState.errors.metric && <p className="text-xs text-red-500">{ruleForm.formState.errors.metric.message}</p>}
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="rule-operator" className="text-sm font-medium text-foreground">Condition</label>
                          <select id="rule-operator" {...ruleForm.register('operator')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none">
                            <option value="gt">{'>'} Greater than</option>
                            <option value="gte">{'>='} Greater or equal</option>
                            <option value="lt">{'<'} Less than</option>
                            <option value="lte">{'<='} Less or equal</option>
                            <option value="eq">{'='} Equals</option>
                            <option value="ne">{'!='} Not equal</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="rule-threshold" className="text-sm font-medium text-foreground">Threshold</label>
                          <input id="rule-threshold" {...ruleForm.register('threshold')} type="number" step="any" placeholder="85" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary" />
                          {ruleForm.formState.errors.threshold && <p className="text-xs text-red-500">{ruleForm.formState.errors.threshold.message}</p>}
                        </div>
                      </div>
                    )}
                    {ruleKind === 'offline' && (
                      <div className="space-y-1.5">
                        <label htmlFor="rule-offline-minutes" className="text-sm font-medium text-foreground">Unreachable for at least (minutes)</label>
                        <input id="rule-offline-minutes" type="number" min={1} max={1440} step={1} {...ruleForm.register('offlineMinutes')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary" />
                        <p className="text-xs text-muted-foreground">
                          Checks run every 5 minutes. 15 means three missed checks in a row, so a BMC that drops one check behind a busy agent link does not page anyone. Resolves when the server answers again.
                        </p>
                        {ruleForm.formState.errors.offlineMinutes && <p className="text-xs text-red-500">{ruleForm.formState.errors.offlineMinutes.message}</p>}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label htmlFor="rule-severity" className="text-sm font-medium text-foreground">Severity</label>
                      <select id="rule-severity" {...ruleForm.register('severity')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none">
                        {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                    <fieldset className="space-y-1.5">
                      <legend className="text-sm font-medium text-foreground">Notify</legend>
                      {channels.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No channels yet. Add one on the Channels tab; alerts still appear in this page.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {channels.map((ch) => {
                            const checked = selectedChannels.includes(ch.id);
                            return (
                              <label key={ch.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${checked ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground'}`}>
                                <input
                                  type="checkbox"
                                  className="accent-primary"
                                  checked={checked}
                                  onChange={(e) =>
                                    ruleForm.setValue(
                                      'channels',
                                      e.target.checked ? [...selectedChannels, ch.id] : selectedChannels.filter((id) => id !== ch.id),
                                    )
                                  }
                                />
                                {ch.name}
                                <span className="text-xs text-muted-foreground">{ch.type}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </fieldset>
                    <div className="space-y-1.5">
                      <label className="text-sm font-medium text-foreground">Description (optional)</label>
                      <input {...ruleForm.register('description')} placeholder="Note for whoever receives this alert" className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary" />
                    </div>
                    <div className="flex justify-end gap-3 pt-2">
                      <Dialog.Close asChild>
                        <button type="button" className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">Cancel</button>
                      </Dialog.Close>
                      <button type="submit" disabled={createRule.isPending} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
                        {createRule.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Create Rule
                      </button>
                    </div>
                  </form>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </div>

          {(() => {
            // Rules whose channels are all gone or switched off fire without telling anyone
            const live = new Set(channels.filter((c) => c.enabled !== false).map((c) => c.id));
            const silent = rules.filter((r) => r.enabled && !r.channels.some((id) => live.has(id)));
            return silent.length > 0 ? (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-700 dark:text-red-300">
                <BellOff className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {silent.length} rule{silent.length === 1 ? ' sends' : 's send'} to nobody: if {silent.length === 1 ? 'it fires' : 'they fire'}, no one is told.{' '}
                  {channels.length === 0 ? 'Add a channel on the Channels tab, then choose it with "Channels" on each rule.' : 'Choose a channel with "Channels" on each rule.'}
                </span>
              </div>
            ) : null;
          })()}

          {rules.length === 0 ? (
            <EmptyState icon={Settings} title="No alert rules" description="Create rules to get notified when metrics exceed thresholds." />
          ) : (
            <div className="space-y-2">
              {rules.map((rule) => (
                <div key={rule.id} className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
                  <div className="flex items-center gap-3">
                    <div className={`h-2 w-2 rounded-full ${rule.enabled ? 'bg-green-500' : 'bg-slate-400'}`} />
                    <div>
                      <p className="font-medium text-foreground">{rule.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {describeRule(rule)}
                        {' · '}
                        {rule.channels.some((id) => channels.some((c) => c.id === id && c.enabled !== false)) ? (
                          rule.channels.map((id) => channels.find((c) => c.id === id)?.name).filter(Boolean).join(', ')
                        ) : (
                          <span className="font-medium text-red-600 dark:text-red-400">sends to nobody</span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent">Channels</button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content align="end" className="z-50 min-w-[200px] rounded-lg border border-border bg-popover p-1 shadow-lg">
                          {channels.length === 0 ? (
                            <p className="px-2.5 py-2 text-xs text-muted-foreground">No channels yet: add one on the Channels tab.</p>
                          ) : (
                            channels.map((ch) => {
                              const on = rule.channels.includes(ch.id);
                              return (
                                <DropdownMenu.CheckboxItem
                                  key={ch.id}
                                  checked={on}
                                  onSelect={(e) => e.preventDefault()}
                                  onCheckedChange={(v) =>
                                    updateRule.mutate(
                                      {
                                        id: rule.id,
                                        // Ids of deleted channels are dropped on the way
                                        data: { channels: v ? [...rule.channels.filter((c) => channels.some((x) => x.id === c)), ch.id] : rule.channels.filter((c) => c !== ch.id) },
                                      },
                                      { onSuccess: () => toast.success(v ? `${rule.name} now sends to ${ch.name}` : `${rule.name} no longer sends to ${ch.name}`) },
                                    )
                                  }
                                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent"
                                >
                                  <span className="flex h-4 w-4 items-center justify-center rounded border border-border">{on && <Check className="h-3 w-3 text-primary" />}</span>
                                  {ch.name}
                                </DropdownMenu.CheckboxItem>
                              );
                            })
                          )}
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                    <SeverityBadge severity={rule.severity} showIcon={false} />
                    <button
                      onClick={() => { if (confirm('Delete this rule?')) deleteRule.mutate(rule.id); }}
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Tabs.Content>

        {/* Channels */}
        <Tabs.Content value="channels" className="mt-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Notification Channels</h2>
            <button
              onClick={() => setChannelDialogOpen(true)}
              className="flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              Add Channel
            </button>
          </div>

          {channels.length === 0 ? (
            <EmptyState icon={Bell} title="No channels configured" description="Add Telegram, WhatsApp, email, Slack or a webhook to receive alerts." />
          ) : (
            <div className="space-y-3">
              {channels.map((channel) => {
                const ChannelIcon = CHANNEL_ICON[channel.type] ?? Webhook;
                const target = channelTarget(channel);
                return (
                  <div key={channel.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <ChannelIcon className="h-4 w-4 text-primary" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{channel.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          <span className="capitalize">{channel.type.toLowerCase()}</span>
                          {target && ` · ${target}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => sendTest(channel)}
                        disabled={testingId === channel.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
                      >
                        {testingId === channel.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                        Send test
                      </button>
                      <span className={`text-xs font-medium ${channel.enabled ? 'text-green-500' : 'text-muted-foreground'}`}>
                        {channel.enabled ? 'Active' : 'Disabled'}
                      </span>
                      <button
                        onClick={() => { if (confirm('Delete this channel?')) deleteChannel.mutate(channel.id); }}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-500 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>

      <ChannelDialog open={channelDialogOpen} onOpenChange={setChannelDialogOpen} />
    </div>
  );
}
