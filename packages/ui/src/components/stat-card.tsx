import React from 'react';
import { cn } from '../utils';

export interface StatCardProps {
  title: string;
  value: string | number;
  description?: string;
  icon?: React.ReactNode;
  trend?: { value: number; label: string };
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

export function StatCard({
  title,
  value,
  description,
  icon,
  trend,
  variant = 'default',
  className,
}: StatCardProps) {
  const variantStyles = {
    default: 'border-border',
    success: 'border-green-500/20 bg-green-500/5',
    warning: 'border-amber-500/20 bg-amber-500/5',
    danger: 'border-red-500/20 bg-red-500/5',
    info: 'border-blue-500/20 bg-blue-500/5',
  };

  return (
    <div
      className={cn(
        'rounded-lg border bg-card p-4 shadow-sm',
        variantStyles[variant],
        className,
      )}
    >
      <div className="flex items-start justify-between">
        <div className="space-y-1">
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="text-2xl font-bold tracking-tight">{value}</p>
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
          {trend && (
            <p
              className={cn(
                'text-xs font-medium',
                trend.value > 0 ? 'text-green-600' : trend.value < 0 ? 'text-red-600' : 'text-muted-foreground',
              )}
            >
              {trend.value > 0 ? '↑' : trend.value < 0 ? '↓' : '→'}{' '}
              {Math.abs(trend.value)}% {trend.label}
            </p>
          )}
        </div>
        {icon && (
          <div
            className={cn(
              'rounded-md p-2 text-muted-foreground',
              variant === 'default' ? 'bg-muted' :
              variant === 'success' ? 'bg-green-500/10 text-green-600' :
              variant === 'warning' ? 'bg-amber-500/10 text-amber-600' :
              variant === 'danger' ? 'bg-red-500/10 text-red-600' :
              'bg-blue-500/10 text-blue-600',
            )}
          >
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}
