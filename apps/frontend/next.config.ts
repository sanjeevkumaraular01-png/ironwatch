import type { NextConfig } from 'next';

/**
 * Content-Security-Policy of the web UI (IW-AUD-009): a second line of defence if a script ever gets
 * injected. It may only talk to IronWatch's own API and socket (connect-src), cannot be framed, cannot
 * load plugins or post forms elsewhere. Scripts keep 'unsafe-inline' because Next.js inlines its page
 * data; a nonce would make every page dynamic. Development adds the API origin and eval for hot reload.
 */
function contentSecurityPolicy(): string {
  const dev = process.env.NODE_ENV !== 'production';
  const api = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
  const connect = ["'self'"];
  if (/^https?:\/\//.test(api)) {
    const origin = new URL(api).origin;
    connect.push(origin, origin.replace(/^http/, 'ws'));
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // Avatars and logos may be links to other sites; data:/blob: for charts, QR codes and screenshots
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

const nextConfig: NextConfig = {
  // Lets `next build` run while `next dev` is up (they must not share one .next directory)
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The Docker image copies .next/standalone (self-contained server.js)
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,

  // No image optimizer: the UI does not use next/image, and /_next/image fetched any https URL from
  // the server (IW-AUD-009). Without allowed hosts it refuses every remote URL.
  images: {
    unoptimized: true,
    remotePatterns: [],
  },

  async headers() {
    return [
      {
        // A new app version must reach phones on their next visit
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },

  async rewrites() {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
    // A relative API URL means nginx already routes /api to the backend; no proxy needed.
    if (!/^https?:\/\//.test(apiUrl)) return [];
    return [
      {
        source: '/api/proxy/:path*',
        destination: `${apiUrl}/:path*`,
      },
    ];
  },

  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts', '@radix-ui/react-icons'],
  },
};

export default nextConfig;
