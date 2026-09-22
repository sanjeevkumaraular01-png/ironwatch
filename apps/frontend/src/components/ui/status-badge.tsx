import { cn } from '@/lib/utils';
import type { AssetStatus } from '@/hooks/use-assets';

const statusConfig: Record<AssetStatus, { label: string; dotClass: string; badgeClass: string }> = {
  ONLINE: {
    label: 'Online',
    dotClass: 'bg-green-500',
    badgeClass: 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20',
  },
  OFFLINE: {
    label: 'Offline',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20',
  },
  DEGRADED: {
    label: 'Degraded',
    dotClass: 'bg-yellow-500',
    badgeClass: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/20',
  },
  CRITICAL: {
    label: 'Critical',
    dotClass: 'bg-red-500 animate-pulse',
    badgeClass: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',
  },
  MAINTENANCE: {
    label: 'Maintenance',
    dotClass: 'bg-blue-500',
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
  },
  UNKNOWN: {
    label: 'Unknown',
    dotClass: 'bg-slate-300',
    badgeClass: 'bg-slate-300/10 text-slate-500 dark:text-slate-500 border-slate-300/20',
  },
};

interface StatusBadgeProps {
  status: AssetStatus;
  showDot?: boolean;
  className?: string;
  variant?: 'badge' | 'dot-label';
}

export function StatusBadge({ status, showDot = true, className, variant = 'badge' }: StatusBadgeProps) {
  const config = statusConfig[status] || statusConfig.UNKNOWN;

  if (variant === 'dot-label') {
    return (
      <span className={cn('inline-flex items-center gap-1.5 text-sm', className)}>
        <span className={cn('h-2 w-2 rounded-full', config.dotClass)} />
        <span className="text-foreground">{config.label}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        config.badgeClass,
        className,
      )}
    >
      {showDot && <span className={cn('h-1.5 w-1.5 rounded-full', config.dotClass)} />}
      {config.label}
    </span>
  );
}

export function StatusDot({ status, className }: { status: AssetStatus; className?: string }) {
  const config = statusConfig[status] || statusConfig.UNKNOWN;
  return <span className={cn('h-2.5 w-2.5 rounded-full', config.dotClass, className)} title={config.label} />;
}
