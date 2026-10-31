/**
 * Where each BMC brand keeps its HTML5 console, so IronWatch can open the screen by itself after signing in.
 * Best effort from the vendors' web interfaces; when none of it matches, the person gets the BMC page with a hint.
 */
export type BmcVendor = 'dell' | 'hpe' | 'supermicro' | 'lenovo' | 'ami' | 'generic';

export interface VendorConsole {
  vendor: BmcVendor;
  label: string;
  /** Pages that show the HTML5 viewer directly once signed in (tried in order) */
  viewerPaths: string[];
  /** Menu entry on the signed-in page that leads to the remote-control page (clicked before launchText) */
  menuText?: string;
  /** Text of the link / button that launches the viewer on the BMC's remote-control page */
  launchText: string;
  /** Where to click by hand when the automatic way did not work */
  hint: string;
  /** VNC ports to try first (IronWatch's own fast console) */
  vncPorts: number[];
}

const VENDORS: Record<BmcVendor, VendorConsole> = {
  dell: {
    vendor: 'dell',
    label: 'Dell iDRAC',
    viewerPaths: ['/restgui/vconsole/index.html'],
    menuText: 'Virtual Console',
    launchText: 'Launch Virtual Console|Virtual Console',
    hint: 'Dashboard → Virtual Console → Launch Virtual Console (HTML5)',
    vncPorts: [5901, 5900],
  },
  hpe: {
    vendor: 'hpe',
    label: 'HPE iLO',
    viewerPaths: ['/irc.html'],
    menuText: 'Remote Console',
    launchText: 'HTML5 Console|HTML5',
    hint: 'Remote Console & Media → HTML5 Console',
    vncPorts: [5900],
  },
  supermicro: {
    vendor: 'supermicro',
    label: 'Supermicro',
    // The 2020+ web UI (X12/X13/H13: single page, login kept in the page) first; the classic UI's CGI page last
    viewerPaths: ['/#/remote-control/ikvm', '/#/remote-control', '/cgi/url_redirect.cgi?url_name=man_ikvm_html5'],
    menuText: 'Remote Control',
    launchText: 'iKVM/HTML5|HTML5|Launch Console|iKVM',
    hint: 'Remote Control → iKVM/HTML5',
    vncPorts: [5900],
  },
  lenovo: {
    vendor: 'lenovo',
    label: 'Lenovo XClarity',
    viewerPaths: ['/#/remote_console', '/#/remote-console'],
    menuText: 'Remote Console',
    launchText: 'Launch Remote Console|Launch',
    hint: 'Remote Console → Launch Remote Console',
    vncPorts: [5900],
  },
  ami: {
    vendor: 'ami',
    label: 'AMI MegaRAC',
    viewerPaths: ['/#remote_control', '/#/remote_control', '/#/remote-control'],
    menuText: 'Remote Control',
    launchText: 'Launch H5Viewer|H5Viewer|Launch Console',
    hint: 'Remote Control → Launch H5Viewer',
    vncPorts: [5900],
  },
  generic: {
    vendor: 'generic',
    label: 'BMC',
    viewerPaths: [],
    launchText: 'HTML5|Launch Console|Remote Console|KVM',
    hint: 'Remote Control / Remote Console',
    vncPorts: [5900],
  },
};

/** Which brand a server's BMC is, from its type, vendor and model. */
export function detectVendor(a: { assetType?: string | null; vendor?: string | null; model?: string | null; manufacturer?: string | null }): VendorConsole {
  const text = [a.assetType, a.vendor, a.model, a.manufacturer].filter(Boolean).join(' ').toLowerCase();
  let v: BmcVendor = 'generic';
  if (a.assetType === 'IDRAC' || /\bdell\b|idrac|poweredge/.test(text)) v = 'dell';
  else if (a.assetType === 'ILO' || /\bhpe?\b|hewlett|proliant|\bilo\b/.test(text)) v = 'hpe';
  else if (/supermicro|super micro|\bsys-|\bx1[0-3]/.test(text)) v = 'supermicro';
  else if (/lenovo|xclarity|thinksystem|\bxcc\b/.test(text)) v = 'lenovo';
  else if (/gigabyte|megarac|hexadata|asrock|\bami\b|sp-x/.test(text)) v = 'ami';
  return VENDORS[v];
}
