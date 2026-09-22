export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center gap-2 mb-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-5 h-5 text-white"
              >
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <path d="M8 21h8M12 17v4" />
                <circle cx="12" cy="10" r="2" />
                <path d="M12 8v-1M12 14v-2" />
              </svg>
            </div>
            <span className="text-2xl font-bold text-white tracking-tight">NexusBMC</span>
          </div>
          <p className="text-slate-400 text-sm">Enterprise Infrastructure Management</p>
        </div>
        {children}
      </div>
    </div>
  );
}
