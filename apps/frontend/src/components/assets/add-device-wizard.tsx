'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { Check, CheckCircle2, Eye, EyeOff, Loader2, Network, Plug, Server, X, XCircle, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api';
import { useAgents, suggestAgent, isIpv4, isPrivateIpv4 } from '@/hooks/use-agents';

const STEPS = ['Primary details', 'Location', 'Network', 'Switch connection', 'PDU connection', 'BMC login'] as const;

const TYPES = [
  { value: 'SERVER', label: 'Server', icon: Server },
  { value: 'BLADE_CHASSIS', label: 'Blade chassis', icon: Server },
  { value: 'PDU', label: 'PDU', icon: Zap },
  { value: 'SWITCH', label: 'Switch', icon: Network },
] as const;
const OTHER_TYPES = [
  { value: 'STORAGE', label: 'Storage' },
  { value: 'UPS', label: 'UPS' },
  { value: 'VMWARE_HOST', label: 'VMware host' },
  { value: 'PROXMOX_NODE', label: 'Proxmox node' },
];
export const INVENTORY_STATUS = [
  { value: 'AVAILABLE', label: 'Available', dot: 'bg-emerald-500' },
  { value: 'IN_USE', label: 'In use', dot: 'bg-sky-500' },
  { value: 'RESERVED', label: 'Reserved', dot: 'bg-amber-500' },
  { value: 'FAULTY', label: 'Faulty', dot: 'bg-red-500' },
  { value: 'DECOMMISSIONED', label: 'Decommissioned', dot: 'bg-slate-400' },
];
const BOARDS = ['Dell iDRAC', 'HPE iLO', 'Supermicro', 'Gigabyte', 'ASRockRack', 'AMI MegaRAC', 'Lenovo XClarity', 'Other'];
const BOARD_VENDOR: Record<string, string> = { 'Dell iDRAC': 'Dell', 'HPE iLO': 'HPE', Supermicro: 'Supermicro', Gigabyte: 'Gigabyte', ASRockRack: 'ASRockRack', 'Lenovo XClarity': 'Lenovo' };

const input = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const reason = (err: unknown) => {
  const d = err instanceof AxiosError ? (err.response?.data as { message?: string | string[]; errors?: string[] } | undefined) : undefined;
  const m = d?.errors?.[0] ?? d?.message;
  return (Array.isArray(m) ? m[0] : m) ?? (err instanceof Error ? err.message : 'unknown error');
};

interface ModelRow { id: string; vendor: string; model: string; type: string; heightU: number | null }
interface DeviceRow { id: string; hostname: string | null; ipmiAddress?: string | null; ipAddress?: string | null }
interface PortRow { name: string; status: string; description: string | null; neighbor: { systemName: string | null } | null }

const empty = {
  name: '', type: 'SERVER', datacenter: '', model: '', vendor: '', serialNumber: '', inventoryStatus: 'AVAILABLE',
  rack: '', rackUnit: '', heightU: '',
  ipAddress: '', additionalIps: '', fqdn: '', macAddress: '', gateway: '', netmask: '', osType: '', agentId: '',
  switchId: '', switchPort: '', serverPort: '',
  pduId: '', pduOutlet: '',
  bmcAddress: '', bmcUsername: '', bmcPassword: '', board: 'Dell iDRAC', redfish: true,
};
type Form = typeof empty;

function Field({ id, label, hint, children, required }: { id: string; label: string; hint?: string; children: React.ReactNode; required?: boolean }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[1fr_200px] sm:items-start sm:gap-4">
      <label htmlFor={id} className="space-y-1.5 text-sm">
        <span className="font-medium text-foreground">
          {label}
          {required && <span className="text-red-500"> *</span>}
        </span>
        {children}
      </label>
      {hint && <p className="text-xs text-muted-foreground sm:pt-7">{hint}</p>}
    </div>
  );
}

/** Add a device step by step: details, rack position, network, switch port, PDU outlet and BMC login, like EasyDCIM. */
export function AddDeviceWizard({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>(empty);
  const [showPw, setShowPw] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (open) {
      setStep(0);
      setF(empty);
      setTest(null);
      setShowPw(false);
    }
  }, [open]);

  const { data: locations } = useQuery({ queryKey: ['location-names'], queryFn: () => apiGet<Array<{ name: string; racks: string[] }>>('/locations/names'), enabled: open });
  const { data: catalog } = useQuery({ queryKey: ['catalog-models'], queryFn: () => apiGet<{ models: ModelRow[] }>('/catalog/models'), enabled: open });
  const { data: agents } = useAgents();
  const { data: switches } = useQuery({ queryKey: ['assets', { type: 'SWITCH', wizard: true }], queryFn: () => apiGet<{ items: DeviceRow[] }>('/assets', { type: 'SWITCH', limit: 100 }), enabled: open });
  const { data: pdus } = useQuery({ queryKey: ['assets', { type: 'PDU', wizard: true }], queryFn: () => apiGet<{ items: DeviceRow[] }>('/assets', { type: 'PDU', limit: 100 }), enabled: open });
  const { data: switchState } = useQuery({
    queryKey: ['switch', f.switchId],
    queryFn: () => apiGet<{ state: { ports: PortRow[] | null } | null }>(`/switches/${f.switchId}`),
    enabled: open && !!f.switchId,
    retry: false,
  });
  const ports = switchState?.state?.ports ?? [];
  const racks = locations?.find((l) => l.name === f.datacenter)?.racks ?? [];
  const suggested = suggestAgent(agents, f.bmcAddress || f.ipAddress);

  // Opening the BMC step: a device named by its private IP ("10.12.14.153") is that BMC, so the
  // address and the DC agent of its network are filled in (still editable)
  const goTo = (next: number) => {
    if (next === 5) {
      setF((x) => {
        const name = x.name.trim();
        const bmcAddress = x.bmcAddress || (!x.ipAddress && isIpv4(name) && isPrivateIpv4(name) ? name : '');
        const agentId = x.agentId || suggestAgent(agents, bmcAddress || x.ipAddress)?.id || '';
        return bmcAddress === x.bmcAddress && agentId === x.agentId ? x : { ...x, bmcAddress, agentId };
      });
    }
    setStep(next);
  };

  // Picking a catalog model fills vendor and height
  const models = catalog?.models ?? [];
  const pickModel = (text: string) => {
    const m = models.find((x) => `${x.vendor} ${x.model}` === text);
    setF((x) => ({ ...x, model: m ? m.model : text, vendor: m ? m.vendor : x.vendor, heightU: m?.heightU ? String(m.heightU) : x.heightU }));
  };

  const payload = useMemo(() => {
    const ips = f.additionalIps.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    return {
      name: f.name.trim(),
      type: f.type,
      datacenter: f.datacenter || undefined,
      model: f.model || undefined,
      // The BMC type tells the vendor when the model did not
      vendor: f.vendor || (f.bmcAddress ? BOARD_VENDOR[f.board] : undefined) || undefined,
      serialNumber: f.serialNumber || undefined,
      inventoryStatus: f.inventoryStatus || undefined,
      rack: f.rack || undefined,
      rackUnit: f.rackUnit || undefined,
      heightU: /^\d+$/.test(f.heightU) ? Number(f.heightU) : undefined,
      ipAddress: f.ipAddress || undefined,
      additionalIps: ips.length ? ips : undefined,
      fqdn: f.fqdn || undefined,
      macAddress: f.macAddress || undefined,
      gateway: f.gateway || undefined,
      netmask: f.netmask || undefined,
      osType: f.osType || undefined,
      agentId: f.agentId || undefined,
      switchId: f.switchId || undefined,
      switchPort: f.switchId ? f.switchPort : undefined,
      serverPort: f.serverPort || undefined,
      pduId: f.pduId || undefined,
      pduOutlet: f.pduId ? f.pduOutlet : undefined,
      bmcAddress: f.bmcAddress || undefined,
      bmcType: f.redfish ? 'REDFISH' : 'IPMI',
      bmcUsername: f.bmcPassword ? f.bmcUsername : undefined,
      bmcPassword: f.bmcPassword || undefined,
    };
  }, [f]);

  const problem = (() => {
    if (!f.name.trim()) return { step: 0, text: 'Enter a name for the device' };
    if (f.switchId && !f.switchPort) return { step: 3, text: 'Choose the switch port' };
    if (f.pduId && !f.pduOutlet) return { step: 4, text: 'Enter the PDU outlet' };
    if (f.bmcPassword && !f.bmcAddress) return { step: 5, text: 'Enter the BMC address' };
    return null;
  })();

  const save = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/onboarding/devices', payload),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset-stats'] });
      toast.success(`${f.name} added`);
      onOpenChange(false);
      router.push(`/assets/${r.id}`);
    },
    onError: (err) => toast.error(`Not added: ${reason(err)}`),
  });
  const bmcTest = useMutation({
    mutationFn: () =>
      apiPost<{ ok: boolean; error?: string; vendor?: string; model?: string; serialNumber?: string; powerState?: string }>(
        '/onboarding/bmc-test',
        { address: f.bmcAddress, agentId: f.agentId || undefined, type: f.redfish ? 'REDFISH' : 'IPMI', username: f.bmcUsername, password: f.bmcPassword },
        { timeout: 60_000 },
      ),
    onSuccess: (r) => {
      setTest(r.ok ? { ok: true, text: `Login works: ${[r.vendor, r.model].filter(Boolean).join(' ') || 'BMC'}${r.serialNumber ? `, S/N ${r.serialNumber}` : ''}${r.powerState ? `, power ${r.powerState}` : ''}` } : { ok: false, text: r.error ?? 'The login did not work' });
      // Fill in what the BMC told us and the person left empty
      if (r.ok) setF((x) => ({ ...x, vendor: x.vendor || r.vendor || '', model: x.model || r.model || '', serialNumber: x.serialNumber || r.serialNumber || '' }));
    },
    onError: (err) => setTest({ ok: false, text: reason(err) }),
  });

  const submit = () => {
    if (problem) {
      setStep(problem.step);
      toast.error(problem.text);
      return;
    }
    save.mutate();
  };

  const chip = (on: boolean) => `flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm transition-colors ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-foreground hover:bg-accent'}`;
  const selectedPort = ports.find((p) => p.name === f.switchPort);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[calc(100%-1.5rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-card shadow-xl">
          {/* Steps */}
          <div className="flex items-start gap-3 border-b border-border px-4 py-3">
            <ol className="flex flex-1 flex-wrap gap-1.5">
              {STEPS.map((s, i) => (
                <li key={s}>
                  <button
                    onClick={() => goTo(i)}
                    className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${step === i ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}
                  >
                    <span className={`flex h-4 w-4 items-center justify-center rounded text-[10px] ${step === i ? 'bg-primary-foreground/20' : 'border border-border'}`}>{i + 1}</span>
                    {s}
                  </button>
                </li>
              ))}
            </ol>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-8">
            <Dialog.Title className="text-lg font-semibold text-foreground">
              {step + 1}. {['Name and type of the device', 'Place it in the rack', 'Network', 'Switch connection (optional)', 'PDU connection (optional)', 'BMC login (optional)'][step]}
            </Dialog.Title>
            <Dialog.Description className="sr-only">Add a device step by step</Dialog.Description>

            {step === 0 && (
              <>
                <Field id="w-name" label="Name" hint="How the device shows up everywhere, e.g. its customer IP or hostname" required>
                  <input id="w-name" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="103.118.182.128" className={input} autoFocus />
                </Field>
                <div className="space-y-1.5 text-sm">
                  <span className="font-medium text-foreground">Device type</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {TYPES.map(({ value, label, icon: Icon }) => (
                      <button key={value} type="button" onClick={() => set('type', value)} className={chip(f.type === value)}>
                        <Icon className="h-4 w-4" /> {label}
                      </button>
                    ))}
                    <select
                      aria-label="Other type"
                      value={OTHER_TYPES.some((t) => t.value === f.type) ? f.type : ''}
                      onChange={(e) => e.target.value && set('type', e.target.value)}
                      className={`${chip(OTHER_TYPES.some((t) => t.value === f.type))} bg-background`}
                    >
                      <option value="">Other…</option>
                      {OTHER_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <Field id="w-dc" label="Location" hint="Data center (Locations page)">
                  <select id="w-dc" value={f.datacenter} onChange={(e) => setF((x) => ({ ...x, datacenter: e.target.value, rack: '' }))} className={input}>
                    <option value="">Not set</option>
                    {locations?.map((l) => (
                      <option key={l.name} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="w-model" label="Device model" hint="Pick from the Catalog (fills vendor and height) or type a new one">
                  <input id="w-model" list="w-models" value={f.vendor && f.model ? `${f.vendor} ${f.model}` : f.model} onChange={(e) => pickModel(e.target.value)} placeholder="Start typing…" className={input} />
                  <datalist id="w-models">
                    {models.map((m) => (
                      <option key={m.id} value={`${m.vendor} ${m.model}`} />
                    ))}
                  </datalist>
                </Field>
                <Field id="w-inv" label="Inventory status" hint="Stock status (separate from online / offline)">
                  <select id="w-inv" value={f.inventoryStatus} onChange={(e) => set('inventoryStatus', e.target.value)} className={input}>
                    {INVENTORY_STATUS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}

            {step === 1 &&
              (!f.datacenter ? (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  Choose a location in step 1 first.{' '}
                  <button onClick={() => setStep(0)} className="font-medium text-primary hover:underline">
                    Choose location
                  </button>
                </div>
              ) : (
                <>
                  <Field id="w-rack" label="Rack" hint={racks.length ? `Racks in ${f.datacenter}` : `No racks set up in ${f.datacenter}: type the rack name`}>
                    <input id="w-rack" list="w-racks" value={f.rack} onChange={(e) => set('rack', e.target.value)} placeholder="R2R3" className={input} />
                    <datalist id="w-racks">
                      {racks.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  </Field>
                  <Field id="w-u" label="Position (U)" hint="Lowest unit the device sits in, e.g. 34">
                    <input id="w-u" inputMode="numeric" value={f.rackUnit} onChange={(e) => set('rackUnit', e.target.value.replace(/[^\d-]/g, ''))} placeholder="34" className={input} />
                  </Field>
                  <Field id="w-h" label="Height (U)" hint="Filled from the model when known">
                    <input id="w-h" inputMode="numeric" value={f.heightU} onChange={(e) => set('heightU', e.target.value.replace(/\D/g, ''))} placeholder="1" className={input} />
                  </Field>
                </>
              ))}

            {step === 2 && (
              <>
                <Field id="w-ip" label="IP address" hint="Main IP of the server (customer / host IP)">
                  <input id="w-ip" value={f.ipAddress} onChange={(e) => set('ipAddress', e.target.value)} placeholder="103.118.182.128" className={input} />
                </Field>
                <Field id="w-ips" label="Additional IP addresses" hint="Other IPs on this device, comma separated">
                  <input id="w-ips" value={f.additionalIps} onChange={(e) => set('additionalIps', e.target.value)} placeholder="103.118.182.129, 103.118.182.130" className={input} />
                </Field>
                <Field id="w-fqdn" label="Hostname" hint="The server's own hostname (DNS name)">
                  <input id="w-fqdn" value={f.fqdn} onChange={(e) => set('fqdn', e.target.value)} placeholder="gpu07.webyne.com" className={input} />
                </Field>
                <Field id="w-mac" label="MAC address" hint="Main network card, XX:YY:ZZ:AA:BB:CC">
                  <input id="w-mac" value={f.macAddress} onChange={(e) => set('macAddress', e.target.value)} placeholder="7c:c2:55:69:41:5b" className={`${input} font-mono`} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field id="w-gw" label="Gateway">
                    <input id="w-gw" value={f.gateway} onChange={(e) => set('gateway', e.target.value)} placeholder="103.118.182.1" className={input} />
                  </Field>
                  <Field id="w-nm" label="Netmask">
                    <input id="w-nm" list="w-masks" value={f.netmask} onChange={(e) => set('netmask', e.target.value)} placeholder="255.255.255.0" className={input} />
                    <datalist id="w-masks">
                      {['255.255.255.0', '255.255.255.128', '255.255.255.192', '255.255.255.224', '255.255.255.240', '255.255.255.248', '255.255.255.252', '255.255.0.0'].map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </Field>
                </div>
                <Field id="w-os" label="Operating system" hint="e.g. Proxmox VE 8, Ubuntu 22.04, Windows Server 2022">
                  <input id="w-os" value={f.osType} onChange={(e) => set('osType', e.target.value)} placeholder="Proxmox VE 8" className={input} />
                </Field>
              </>
            )}

            {step === 3 && (
              <>
                <Field id="w-sw" label="Switch" hint="Switches added in IronWatch (type Switch)">
                  <select id="w-sw" value={f.switchId} onChange={(e) => setF((x) => ({ ...x, switchId: e.target.value, switchPort: '' }))} className={input}>
                    <option value="">Not connected / skip</option>
                    {switches?.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.hostname ?? s.ipmiAddress ?? s.ipAddress ?? s.id}
                      </option>
                    ))}
                  </select>
                </Field>
                {f.switchId && (
                  <>
                    <Field id="w-port" label="Switch port" hint={ports.length ? 'Ports IronWatch read from the switch' : 'Type the port, e.g. Ethernet12/1'} required>
                      <input id="w-port" list="w-ports" value={f.switchPort} onChange={(e) => set('switchPort', e.target.value)} placeholder="Ethernet12/1" className={`${input} font-mono`} />
                      <datalist id="w-ports">
                        {ports.map((p) => (
                          <option key={p.name} value={p.name}>
                            {`${p.status}${p.neighbor?.systemName ? ` · ${p.neighbor.systemName}` : ''}${p.description ? ` · ${p.description}` : ''}`}
                          </option>
                        ))}
                      </datalist>
                    </Field>
                    <Field id="w-sport" label="Server's port (optional)" hint="The server's network card, e.g. eno1">
                      <input id="w-sport" value={f.serverPort} onChange={(e) => set('serverPort', e.target.value)} placeholder="eno1" className={input} />
                    </Field>
                    {f.switchPort && (
                      <p className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${selectedPort ? 'border-border' : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                        <Plug className="h-4 w-4" />
                        {selectedPort
                          ? `${selectedPort.name}: link ${selectedPort.status}${selectedPort.neighbor?.systemName ? `, sees ${selectedPort.neighbor.systemName}` : ''}`
                          : ports.length
                            ? `${f.switchPort} is not a port IronWatch read on this switch`
                            : 'IronWatch has not read this switch yet: the link is saved as typed'}
                      </p>
                    )}
                  </>
                )}
              </>
            )}

            {step === 4 && (
              <>
                <Field id="w-pdu" label="Power device (PDU)" hint="PDUs added in IronWatch (type PDU)">
                  <select id="w-pdu" value={f.pduId} onChange={(e) => setF((x) => ({ ...x, pduId: e.target.value, pduOutlet: '' }))} className={input}>
                    <option value="">Not connected / skip</option>
                    {pdus?.items.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.hostname ?? p.ipAddress ?? p.id}
                      </option>
                    ))}
                  </select>
                </Field>
                {f.pduId && (
                  <Field id="w-outlet" label="Power outlet" hint="Outlet number on the PDU" required>
                    <input id="w-outlet" value={f.pduOutlet} onChange={(e) => set('pduOutlet', e.target.value)} placeholder="7" className={input} />
                  </Field>
                )}
                {!pdus?.items.length && <p className="text-xs text-muted-foreground">No PDU in IronWatch yet. Add the PDU as a device (type PDU) first, then link servers to its outlets.</p>}
              </>
            )}

            {step === 5 && (
              <>
                <Field id="w-bmc" label="BMC / IPMI address" hint="iDRAC / iLO / IPMI IP of this server">
                  <input id="w-bmc" value={f.bmcAddress} onChange={(e) => { set('bmcAddress', e.target.value); setTest(null); }} placeholder="10.12.14.96" className={input} />
                </Field>
                <Field id="w-agent" label="Reached via" hint={suggested && !f.agentId ? `Suggested: ${suggested.name}` : 'Private BMC networks go through their DC agent'}>
                  <select id="w-agent" value={f.agentId} onChange={(e) => { set('agentId', e.target.value); setTest(null); }} className={input}>
                    <option value="">Directly from IronWatch</option>
                    {agents?.map((a) => (
                      <option key={a.id} value={a.id}>
                        DC agent: {a.name}
                        {a.online ? '' : ' (offline)'}
                      </option>
                    ))}
                  </select>
                  {suggested && !f.agentId && (
                    <button type="button" onClick={() => set('agentId', suggested.id)} className="mt-1 text-xs font-medium text-primary hover:underline">
                      Use {suggested.name}
                    </button>
                  )}
                </Field>
                <Field id="w-user" label="Username">
                  <input id="w-user" value={f.bmcUsername} onChange={(e) => { set('bmcUsername', e.target.value); setTest(null); }} placeholder="root / ADMIN" autoComplete="off" className={input} />
                </Field>
                <Field id="w-pass" label="Password" hint="Stored encrypted; nobody sees it again">
                  <span className="relative block">
                    <input id="w-pass" type={showPw ? 'text' : 'password'} value={f.bmcPassword} onChange={(e) => { set('bmcPassword', e.target.value); setTest(null); }} autoComplete="new-password" className={`${input} pr-10`} />
                    <button type="button" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </span>
                </Field>
                <Field id="w-board" label="BMC type" hint="Sets the vendor when the model did not">
                  <select id="w-board" value={f.board} onChange={(e) => set('board', e.target.value)} className={input}>
                    {BOARDS.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                </Field>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" checked={f.redfish} onChange={(e) => { set('redfish', e.target.checked); setTest(null); }} className="h-4 w-4 accent-primary" />
                  Redfish support (recommended; all current iDRAC, iLO, Supermicro, Gigabyte and AMI BMCs have it)
                </label>
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <p className="text-sm font-medium text-foreground">Test connection</p>
                  <button
                    type="button"
                    onClick={() => bmcTest.mutate()}
                    disabled={!f.bmcAddress || !f.bmcUsername || !f.bmcPassword || bmcTest.isPending}
                    className="flex items-center gap-2 rounded-lg border border-primary/50 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                  >
                    {bmcTest.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Quick connection test
                  </button>
                  {test && (
                    <p className={`flex items-start gap-2 text-sm ${test.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {test.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />} {test.text}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
            <button onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-accent disabled:opacity-40">
              Back
            </button>
            <div className="flex gap-2">
              {step < STEPS.length - 1 && (
                <button onClick={submit} disabled={save.isPending || !f.name.trim()} className="rounded-lg border border-primary/50 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-50">
                  Add device now
                </button>
              )}
              {step < STEPS.length - 1 ? (
                <button onClick={() => goTo(step + 1)} className="rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground">
                  Continue
                </button>
              ) : (
                <button onClick={submit} disabled={save.isPending} className="flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60">
                  {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Complete setup
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
