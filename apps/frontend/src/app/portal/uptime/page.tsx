'use client';

import { UptimeReport } from '@/components/sla/uptime-report';

/** A customer's monthly availability report for their own servers. */
export default function PortalUptimePage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Uptime</h1>
        <p className="mt-1 text-sm text-muted-foreground">How available your servers were each month. Download the PDF for your records.</p>
      </div>
      <UptimeReport />
    </div>
  );
}
