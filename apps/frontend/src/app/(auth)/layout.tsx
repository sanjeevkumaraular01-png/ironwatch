import { Zap } from 'lucide-react';
import { DataCenterBackdrop } from '@/components/auth/data-center-backdrop';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="dark relative flex min-h-screen items-center justify-center overflow-hidden bg-[#050a18] p-4 text-slate-100">
      <DataCenterBackdrop />

      <div className="relative z-10 w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary shadow-[0_0_40px_-4px] shadow-primary/70">
            <Zap className="h-7 w-7 text-primary-foreground" />
          </div>
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-white">NexusBMC</h1>
            <p className="mt-0.5 text-sm text-slate-400">Out-of-Band Infrastructure Management</p>
          </div>
        </div>

        {children}

        <p className="mt-6 text-center text-xs text-slate-500">
          NexusBMC © {new Date().getFullYear()} — Enterprise Infrastructure Management
        </p>
      </div>
    </div>
  );
}
