'use client';

import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { ShieldAlert } from 'lucide-react';

export const IP_BLOCKED_EVENT = 'iw-ip-blocked';

/** Shown when IronWatch's security refuses this browser's IP, instead of pages full of zeros. */
export function BlockedBanner() {
  const [info, setInfo] = useState<{ ip?: string; blockedUntil?: string | null } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setInfo((e as CustomEvent<{ ip?: string; blockedUntil?: string | null }>).detail ?? {});
    window.addEventListener(IP_BLOCKED_EVENT, on);
    return () => window.removeEventListener(IP_BLOCKED_EVENT, on);
  }, []);
  if (!info) return null;
  const until = info.blockedUntil ? new Date(info.blockedUntil) : null;
  return (
    <div role="alert" className="flex items-start gap-3 border-b border-red-500/40 bg-red-600 px-4 py-3 text-sm text-white">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
      <div>
        <p className="font-semibold">
          IronWatch has blocked your IP address{info.ip ? ` (${info.ip})` : ''} {until ? `until ${format(until, 'HH:mm')}` : 'until an administrator unblocks it'}.
        </p>
        <p className="mt-0.5 text-white/90">
          This happens after several wrong passwords or suspicious requests. Your data is safe; pages stay empty until the block ends. An administrator
          on another network can unblock it under Security → Blocked IPs, and add your office IP under Security → Trusted IPs so it does not happen again.
        </p>
      </div>
    </div>
  );
}
