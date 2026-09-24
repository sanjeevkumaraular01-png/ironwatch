import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-sm text-center">
        <p className="font-mono text-sm text-muted-foreground">404</p>
        <h1 className="mt-2 text-xl font-semibold text-foreground">This page does not exist</h1>
        <p className="mt-2 text-sm text-muted-foreground">The link may be old or mistyped.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/dashboard" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
            Go to dashboard
          </Link>
          <Link href="/assets" className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">
            Assets
          </Link>
        </div>
      </div>
    </div>
  );
}
