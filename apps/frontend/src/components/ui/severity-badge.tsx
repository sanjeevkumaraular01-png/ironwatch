import { cn } from '@/lib/utils';
import type { AlertSeverity } from '@/hooks/use-alerts';
import { Info, AlertTriangle, XCircle, Zap } from 'lucide-react';

const severityConfig: Record<AlertSeverity, { label: string; badgeClass: string; Icon: React.ElementType }> = {
  INFO: {
    label: 'Info',
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
    Icon: Info,
  },
  WARNING: {
    label: 'Warning',
    badgeClass: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/20',
    Icon: AlertTriangle,
  },
  ERROR: {
    label: 'Error',
    badgeClass: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
    Icon: XCircle,
  },
  CRITICAL: {
    label: 'Critical',
    badgeClass: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',
    Icon: Zap,
  },
};

interface SeverityBadgeProps {
  severity: AlertSeverity;
  showIcon?: boolean;
  className?: string;
}

export function SeverityBadge({ severity, showIcon = true, className }: SeverityBadgeProps) {
  const config = severityConfig[severity] || severityConfig.INFO;
  const { Icon } = config;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        config.badgeClass,
        className,
      )}
    >
      {showIcon && <Icon className="h-3 w-3" />}
      {config.label}
    </span>
  );
}
