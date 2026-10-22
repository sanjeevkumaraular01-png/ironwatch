'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { apiPatch, apiPost } from '@/lib/api';
import { errText, Field, inputCls, LocationRow, Modal } from './locations-shared';

export function LocationForm({ open, onOpenChange, initial }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: Pick<LocationRow, 'id' | 'name' | 'code' | 'city' | 'country' | 'address' | 'provider' | 'powerCapacityKw' | 'notes'> }) {
  const qc = useQueryClient();
  const blank = { name: '', code: '', provider: '', city: '', country: 'India', address: '', powerCapacityKw: '', notes: '' };
  const [f, setF] = useState(
    initial
      ? { name: initial.name, code: initial.code ?? '', provider: initial.provider ?? '', city: initial.city ?? '', country: initial.country ?? '', address: initial.address ?? '', powerCapacityKw: initial.powerCapacityKw?.toString() ?? '', notes: initial.notes ?? '' }
      : blank,
  );
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, name: f.name.trim(), powerCapacityKw: f.powerCapacityKw ? Number(f.powerCapacityKw) : null };
      return initial ? apiPatch(`/locations/${initial.id}`, body) : apiPost('/locations', body);
    },
    onSuccess: () => {
      toast.success(initial ? 'Location saved' : 'Location added');
      qc.invalidateQueries({ queryKey: ['locations'] });
      qc.invalidateQueries({ queryKey: ['location'] });
      if (!initial) setF(blank);
      onOpenChange(false);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={initial ? `Edit ${initial.name}` : 'New location'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim()) save.mutate();
        }}
      >
        <Field id="loc-name" label="Name" hint={initial ? 'Renaming also renames it on every server in it.' : 'The same name you use on servers, e.g. Delhi/NCR Yotta'}>
          <input id="loc-name" value={f.name} onChange={set('name')} className={inputCls} maxLength={60} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="loc-provider" label="Operator">
            <input id="loc-provider" value={f.provider} onChange={set('provider')} className={inputCls} placeholder="Yotta, CtrlS, NTT…" />
          </Field>
          <Field id="loc-code" label="Short code">
            <input id="loc-code" value={f.code} onChange={set('code')} className={inputCls} placeholder="NM1" maxLength={20} />
          </Field>
          <Field id="loc-city" label="City">
            <input id="loc-city" value={f.city} onChange={set('city')} className={inputCls} />
          </Field>
          <Field id="loc-country" label="Country">
            <input id="loc-country" value={f.country} onChange={set('country')} className={inputCls} />
          </Field>
        </div>
        <Field id="loc-power" label="Contracted power (kW, optional)">
          <input id="loc-power" type="number" min={0} step="0.1" value={f.powerCapacityKw} onChange={set('powerCapacityKw')} className={inputCls} />
        </Field>
        <Field id="loc-address" label="Address (optional)">
          <textarea id="loc-address" value={f.address} onChange={set('address')} rows={2} className={inputCls} />
        </Field>
        <button type="submit" disabled={!f.name.trim() || save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {initial ? 'Save' : 'Add location'}
        </button>
      </form>
    </Modal>
  );
}
