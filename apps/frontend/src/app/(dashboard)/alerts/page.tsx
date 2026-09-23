'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import * as Tabs from '@radix-ui/react-tabs';
import * as Dialog from '@radix-ui/react-dialog';
import {
  useAlerts,
  useAlertRules,
  useAlertChannels,
  useAcknowledgeAlert,
  useResolveAlert,
  useCreateAlertRule,
  useDeleteAlertRule,
  useDeleteAlertChannel,
  useCreateAlertChannel,
  type AlertFilters,
  type AlertSeverity,
} from '@/hooks/use-alerts';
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
  })
  .refine((d) => d.kind !== 'metric' || !!d.metric, { message: 'Choose a sensor', path: ['metric'] })
  .refine((d) => d.kind !== 'metric' || (d.threshold !== undefined && !Number.isNaN(d.threshold)), {
    message: 'Threshold is required',
    path: ['threshold'],
  });
type RuleFormData = z.infer<typeof ruleSchema>;

function describeRule(rule: { condition?: string; metric: string; operator: string; threshold: number }) {
  if (rule.condition === 'OFFLINE') return 'Server stops responding (unreachable BMC)';
  if (rule.condition === 'STATUS_CHANGE') return 'Server health turns degraded or critical';
  const metric = METRIC_LABEL[rule.metric] ?? rule.metric;
  return `${metric} ${OPERATOR_SYMBOL[rule.operator] ?? rule.operator} ${rule.threshold}`;
}

const channelSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  type: z.enum(['EMAIL', 'SLACK', 'WEBHOOK', 'PAGERDUTY']),
  target: z.string().min(1, 'Target is required'),
  enabled: z.boolean().default(true),
});
type ChannelFormData = z.infer<typeof channelSchema>;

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
  const deleteChannel = useDeleteAlertChannel();
  const createChannel = useCreateAlertChannel();

  const alerts = alertsData?.items ?? [];
  const rules = rulesData?.items ?? [];
  const channels = channelsData?.items ?? [];

  const ruleForm = useForm<RuleFormData>({
    resolver: zodResolver(ruleSchema),
    defaultValues: { kind: 'metric', operator: 'gt', severity: 'WARNING', enabled: true, channels: [] },
  });
  const ruleKind = ruleForm.watch('kind');
  const selectedChannels = ruleForm.watch('channels') ?? [];

  const channelForm = useForm<ChannelFormData>({
    resolver: zodResolver(channelSchema),
    defaultValues: { type: 'EMAIL', enabled: true },
  });

  const handleCreateChannel = async (data: ChannelFormData) => {
    const configKey = data.type === 'EMAIL' ? 'to' : data.type === 'SLACK' ? 'webhookUrl' : data.type === 'PAGERDUTY' ? 'integrationKey' : 'url';
    try {
      await createChannel.mutateAsync({ name: data.name, type: data.type, config: { [configKey]: data.target }, enabled: data.enabled });
      toast.success('Channel created');
      setChannelDialogOpen(false);
      channelForm.reset();
    } catch {
      toast.error('Failed to create channel');
    }
  };

  const channelType = channelForm.watch('type');
  const channelTargetLabel = channelType === 'EMAIL' ? 'Email address(es)' : channelType === 'SLACK' ? 'Slack webhook URL' : channelType === 'PAGERDUTY' ? 'Integration key' : 'Webhook URL';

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
        : { ...common, condition: data.kind === 'offline' ? ('OFFLINE' as const) : ('STATUS_CHANGE' as const) };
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
        <div className="flex items-center justify-between gap-4">
          <Tabs.List className="flex rounded-lg border border-border bg-muted p-1">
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
                className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          {(activeTab === 'open' || activeTab === 'acked' || activeTab === 'all') && (
            <div className="flex gap-2">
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
                <table className="w-full text-sm">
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
                      <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                        Fires when a collection cycle cannot reach the server&apos;s BMC, and resolves when it answers again.
                      </p>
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
                        {rule.channels.length === 0
                          ? 'no notifications'
                          : rule.channels.map((id) => channels.find((c) => c.id === id)?.name ?? 'removed channel').join(', ')}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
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
            <EmptyState icon={Bell} title="No channels configured" description="Add email, Slack, or webhook channels to receive alerts." />
          ) : (
            <div className="space-y-3">
              {channels.map((channel) => {
                const ChannelIcon = channel.type === 'EMAIL' ? Mail : channel.type === 'SLACK' ? Slack : Webhook;
                return (
                  <div key={channel.id} className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted">
                        <ChannelIcon className="h-4 w-4 text-primary" />
                      </div>
                      <div>
                        <p className="font-medium text-foreground">{channel.name}</p>
                        <p className="text-xs text-muted-foreground capitalize">{channel.type.toLowerCase()}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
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

      {/* Add Channel dialog */}
      <Dialog.Root open={channelDialogOpen} onOpenChange={setChannelDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-foreground">Add Notification Channel</Dialog.Title>
              <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <form onSubmit={channelForm.handleSubmit(handleCreateChannel)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Name</label>
                <input
                  {...channelForm.register('name')}
                  placeholder="e.g. Ops Team Email"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {channelForm.formState.errors.name && (
                  <p className="text-xs text-red-500">{channelForm.formState.errors.name.message}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Type</label>
                <select
                  {...channelForm.register('type')}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  <option value="EMAIL">Email</option>
                  <option value="SLACK">Slack</option>
                  <option value="WEBHOOK">Webhook</option>
                  <option value="PAGERDUTY">PagerDuty</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">{channelTargetLabel}</label>
                <input
                  {...channelForm.register('target')}
                  placeholder={channelType === 'EMAIL' ? 'ops@example.com' : channelType === 'SLACK' ? 'https://hooks.slack.com/…' : channelType === 'PAGERDUTY' ? 'abc123xyz' : 'https://…'}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {channelForm.formState.errors.target && (
                  <p className="text-xs text-red-500">{channelForm.formState.errors.target.message}</p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">
                  Cancel
                </Dialog.Close>
                <button
                  type="submit"
                  disabled={createChannel.isPending}
                  className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {createChannel.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create Channel
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
