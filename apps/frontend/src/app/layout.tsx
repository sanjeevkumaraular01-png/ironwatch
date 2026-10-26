import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: {
    default: 'Webyne IronWatch',
    template: '%s | IronWatch',
  },
  description:
    'Enterprise Out-of-Band Infrastructure Management Platform — manage servers, IPMI, OpenBMC, Redfish, VMware, and Proxmox from a single pane of glass.',
  keywords: ['BMC', 'IPMI', 'Redfish', 'OpenBMC', 'VMware', 'Proxmox', 'infrastructure management'],
  authors: [{ name: 'Webyne' }],
  robots: {
    index: false, // Internal tool — no indexing
    follow: false,
  },
  icons: {
    icon: [{ url: '/icons/icon.svg', type: 'image/svg+xml' }, { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    apple: '/apple-touch-icon.png',
  },
  // iPhone: "Add to Home Screen" opens IronWatch full screen like an app
  appleWebApp: { capable: true, title: 'IronWatch', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f7fa' },
    { media: '(prefers-color-scheme: dark)', color: '#070b14' },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased min-h-screen bg-background`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
