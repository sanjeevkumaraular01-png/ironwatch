'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';

export type AlertSeverity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type ChannelType = 'EMAIL' | 'SLACK' | 'WEBHOOK' | 'TELEGRAM' | 'WHATSAPP' | 'PAGERDUTY' | 'TEAMS' | 'OPSGENIE';

export interface Alert {
  id: string;
  assetId: string;
  assetHostname?: string;
  ruleId: string;
  ruleName: string;
  severity: AlertSeverity;
  status: AlertStatus;
  message: string;
  value?: string | number;
  threshold?: string | number;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRule {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  assetType?: string;
  metric: string;
  operator: 'gt' | 'lt' | 'gte' | 'lte' | 'eq' | 'ne';
  /** Backend condition: a numeric comparison, OFFLINE, or STATUS_CHANGE */
  condition?: string;
  threshold: number;
  severity: AlertSeverity;
  durationSeconds?: number;
  cooldownMinutes?: number;
  /** Metric rules: readings this recent are judged. OFFLINE rules: fires once the server has not answered this long. */
  windowMinutes?: number;
  channels: string[];
  createdAt: string;
}

export interface CreateAlertRuleInput {
  name: string;
  description?: string;
  enabled?: boolean;
  severity: AlertSeverity;
  channels: string[];
  /** Metric rules */
  metric?: string;
  operator?: AlertRule['operator'];
  threshold?: number;
  /** Status rules: OFFLINE or STATUS_CHANGE */
  condition?: 'OFFLINE' | 'STATUS_CHANGE';
  cooldownMinutes?: number;
  windowMinutes?: number;
}

export interface AlertChannel {
  id: string;
  name: string;
  type: ChannelType;
  enabled: boolean;
  config: Record<string, string>;
  createdAt: string;
}

export interface AlertFilters {
  status?: AlertStatus;
  severity?: AlertSeverity;
  assetId?: string;
  page?: number;
  limit?: number;
}

export function useAlerts(filters: AlertFilters = {}) {
  return useQuery({
    queryKey: ['alerts', filters],
    queryFn: () => apiGet<{ items: Alert[]; total: number; page: number; totalPages: number }>('/alerting/events', filters as Record<string, unknown>),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useRecentAlerts(limit = 10) {
  return useQuery({
    queryKey: ['alerts', 'recent', limit],
    queryFn: () => apiGet<{ items: Alert[] }>('/alerting/events', { status: 'OPEN', limit, page: 1 }),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useAlertRules() {
  return useQuery({
    queryKey: ['alert-rules'],
    queryFn: () => apiGet<{ items: AlertRule[] }>('/alerting/rules'),
    staleTime: 60_000,
  });
}

export function useAlertChannels() {
  return useQuery({
    queryKey: ['alert-channels'],
    queryFn: () => apiGet<{ items: AlertChannel[] }>('/alerting/channels'),
    staleTime: 60_000,
  });
}

export function useAcknowledgeAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (alertId: string) => apiPost<Alert>(`/alerting/events/${alertId}/acknowledge`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
}

export function useResolveAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (alertId: string) => apiPost<Alert>(`/alerting/events/${alertId}/resolve`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
}

export function useCreateAlertRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateAlertRuleInput) => apiPost<AlertRule>('/alerting/rules', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alert-rules'] });
    },
  });
}

export function useUpdateAlertRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<AlertRule> }) => apiPatch<AlertRule>(`/alerting/rules/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alert-rules'] });
    },
  });
}

export function useDeleteAlertRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/alerting/rules/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alert-rules'] });
    },
  });
}

export function useCreateAlertChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<AlertChannel, 'id' | 'createdAt'>) => apiPost<AlertChannel>('/alerting/channels', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alert-channels'] });
    },
  });
}

export function useDeleteAlertChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/alerting/channels/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['alert-channels'] });
    },
  });
}

/** Sends a test message through a saved channel; resolves with the server's verdict. */
export function useTestAlertChannel() {
  return useMutation({
    mutationFn: (id: string) => apiPost<{ success: boolean; message: string }>(`/alerting/channels/${id}/test`),
  });
}

/** Whether the server has email (SMTP) set up, and the address it sends from. */
export function useChannelSetup() {
  return useQuery({
    queryKey: ['alert-channel-setup'],
    queryFn: () => apiGet<{ emailConfigured: boolean; emailFrom: string | null }>('/alerting/channels/setup'),
    staleTime: 60_000,
  });
}

export interface TelegramChat {
  id: string;
  title: string;
  type: string;
}

/** Chats that recently messaged the bot, so the chat id does not have to be looked up by hand. */
export function useFindTelegramChats() {
  return useMutation({
    mutationFn: (botToken: string) => apiPost<{ bot: string; chats: TelegramChat[] }>('/alerting/telegram/chats', { botToken }),
  });
}
