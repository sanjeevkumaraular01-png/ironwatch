import { ShieldCheck } from 'lucide-react';
import { DataCenterBackdrop } from '@/components/auth/data-center-backdrop';
import { BlockedBanner } from '@/components/layout/blocked-banner';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="dark relative flex min-h-screen items-center justify-center overflow-hidden bg-[#050a18] p-4 text-slate-100">
      <DataCenterBackdrop />
      <div className="fixed inset-x-0 top-0 z-50">
        <BlockedBanner />
      </div>

      <div className="relative z-10 w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary shadow-[0_0_40px_-4px] shadow-primary/70">
            <ShieldCheck className="h-7 w-7 text-primary-foreground" />
          </div>
          <div className="text-center">
            <p className="text-xs font-medium uppercase tracking-[0.2em] text-slate-400">Webyne</p>
            <h1 className="text-2xl font-bold tracking-tight text-white">IronWatch</h1>
            <p className="mt-0.5 text-sm text-slate-400">Out-of-Band Infrastructure Management</p>
          </div>
        </div>

        {children}

        <p className="mt-6 text-center text-xs text-slate-500">
          © {new Date().getFullYear()} Webyne · IronWatch server management
        </p>
      </div>
    </div>
  );
}
