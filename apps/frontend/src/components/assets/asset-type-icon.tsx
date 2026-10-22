import { cn } from '@/lib/utils';
import {
  Server,
  Cloud,
  Database,
  Network,
  HardDrive,
  Box,
  Cpu,
  Plug,
  BatteryCharging,
  LayoutGrid,
} from 'lucide-react';
import type { AssetType } from '@/hooks/use-assets';

const typeConfig: Record<AssetType, { label: string; Icon: React.ElementType; colorClass: string }> = {
  SERVER: { label: 'Server', Icon: Server, colorClass: 'text-blue-500' },
  BMC: { label: 'BMC', Icon: Cpu, colorClass: 'text-indigo-500' },
  OPENBMC: { label: 'OpenBMC', Icon: Cpu, colorClass: 'text-indigo-400' },
  IDRAC: { label: 'Dell iDRAC', Icon: Cpu, colorClass: 'text-sky-500' },
  ILO: { label: 'HPE iLO', Icon: Cpu, colorClass: 'text-emerald-500' },
  VMWARE_HOST: { label: 'VMware Host', Icon: Cloud, colorClass: 'text-orange-500' },
  PROXMOX_NODE: { label: 'Proxmox Node', Icon: Database, colorClass: 'text-green-500' },
  STORAGE: { label: 'Storage', Icon: HardDrive, colorClass: 'text-slate-500' },
  SWITCH: { label: 'Switch', Icon: Network, colorClass: 'text-purple-500' },
  PDU: { label: 'PDU', Icon: Plug, colorClass: 'text-amber-500' },
  UPS: { label: 'UPS', Icon: BatteryCharging, colorClass: 'text-yellow-500' },
  BLADE_CHASSIS: { label: 'Blade chassis', Icon: LayoutGrid, colorClass: 'text-violet-400' },
  UNKNOWN: { label: 'Unknown', Icon: Box, colorClass: 'text-slate-400' },
};

interface AssetTypeIconProps {
  type: AssetType;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  className?: string;
}

const sizeMap = { sm: 'h-3.5 w-3.5', md: 'h-4 w-4', lg: 'h-5 w-5' };

export function AssetTypeIcon({ type, size = 'md', showLabel = false, className }: AssetTypeIconProps) {
  const config = typeConfig[type] || typeConfig.UNKNOWN;
  const { Icon, colorClass, label } = config;

  if (showLabel) {
    return (
      <span className={cn('inline-flex items-center gap-1.5', className)}>
        <Icon className={cn(sizeMap[size], colorClass)} />
        <span className="text-sm text-muted-foreground">{label}</span>
      </span>
    );
  }

  return <Icon className={cn(sizeMap[size], colorClass, className)} title={label} />;
}

export function assetTypeLabel(type: AssetType): string {
  return typeConfig[type]?.label || 'Unknown';
}
