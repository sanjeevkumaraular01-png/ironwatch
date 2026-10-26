import type { MetadataRoute } from 'next';

/** Makes IronWatch installable as an app on Android, iPhone and desktop. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/dashboard',
    name: 'Webyne IronWatch',
    short_name: 'IronWatch',
    description: 'Servers, alerts, power and console of the Webyne data centers.',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#070b14',
    theme_color: '#070b14',
    categories: ['business', 'utilities'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Alerts', url: '/alerts', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Servers', url: '/assets', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'NOC wall', url: '/noc', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
