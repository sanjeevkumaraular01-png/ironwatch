/**
 * Modules an organisation can show or hide in the web UI (Settings → Features).
 * Hiding a module only removes it from the interface; its API, data and background jobs keep
 * running, so switching it back on restores everything. Defaults must match the backend's
 * FEATURE_DEFAULTS in organizations.service.ts.
 */
export const FEATURES = {
  discovery: { label: 'Discovery', description: 'Scan network ranges for BMCs and servers', routes: ['/discovery'], default: true },
  ipmi: { label: 'IPMI', description: 'IPMI power control and sensor pages', routes: ['/ipmi'], default: true },
  firmware: { label: 'Firmware', description: 'BMC and BIOS firmware updates', routes: ['/firmware'], default: true },
  kvm: { label: 'Console', description: "A server's screen, keyboard and mouse: VNC where the BMC has it, otherwise the BMC's own HTML5 console opened by IronWatch", routes: ['/console', '/kvm'], default: true },
  bmcWebConsole: { label: 'BMC web console', description: "Open the BMC's own web interface (iDRAC, iLO) through IronWatch", routes: [], default: false },
  virtualMedia: { label: 'Virtual Media', description: 'Mount ISO images on servers', routes: ['/virtual-media'], default: false },
  vmware: { label: 'VMware', description: 'ESXi hosts and virtual machines', routes: ['/vmware'], default: false },
  proxmox: { label: 'Proxmox', description: 'Proxmox clusters, nodes and VMs', routes: ['/proxmox'], default: false },
  s3: { label: 'S3 Workspace', description: 'Object storage: buckets, files and scoped access keys on your own storage nodes', routes: ['/s3'], default: false },
} as const;

export type FeatureKey = keyof typeof FEATURES;
export type FeatureFlags = Record<FeatureKey, boolean>;

export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export const DEFAULT_FEATURES = Object.fromEntries(FEATURE_KEYS.map((k) => [k, FEATURES[k].default])) as FeatureFlags;

/** The module a URL belongs to, if it is one that can be hidden. */
export function featureForPath(pathname: string): FeatureKey | null {
  for (const key of FEATURE_KEYS) {
    if (FEATURES[key].routes.some((r) => pathname === r || pathname.startsWith(`${r}/`))) return key;
  }
  return null;
}
