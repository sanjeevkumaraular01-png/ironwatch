'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

interface AssetIp {
  id: string;
  address: string;
  status: string;
  description: string | null;
  prefix: number;
  subnet: { id: string; cidr: string; gateway: string | null; vlan: number | null };
}

/** Addresses recorded for this server in IP address management. */
export function AssetIps({ assetId }: { assetId: string }) {
  const { data, isError } = useQuery({ queryKey: ['asset-ips', assetId], queryFn: () => apiGet<AssetIp[]>(`/ipam/assets/${assetId}`), retry: false });
  if (isError) return <span className="text-muted-foreground">—</span>;
  if (!data?.length)
    return (
      <Link href="/ipam" className="text-muted-foreground hover:text-primary">
        None recorded
      </Link>
    );
  return (
    <span className="flex flex-wrap gap-1.5">
      {data.map((ip) => (
        <Link
          key={ip.id}
          href={`/ipam/${ip.subnet.id}`}
          title={`${ip.subnet.cidr}${ip.subnet.gateway ? ` · gateway ${ip.subnet.gateway}` : ''}${ip.subnet.vlan ? ` · VLAN ${ip.subnet.vlan}` : ''}${ip.description ? ` · ${ip.description}` : ''}`}
          className="rounded-md border border-border px-1.5 py-0.5 font-mono text-xs hover:border-primary/50"
        >
          {ip.address}/{ip.prefix}
          {ip.status === 'RESERVED' ? ' (reserved)' : ''}
        </Link>
      ))}
    </span>
  );
}
