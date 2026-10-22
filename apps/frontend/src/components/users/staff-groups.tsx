'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Lock, Plus, Trash2, UsersRound, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { errText, inputCls } from '@/components/locations/locations-shared';
import { cn } from '@/lib/utils';

interface Group {
  id: string;
  name: string;
  description: string | null;
  policies: number;
  members: Array<{ id: string; email: string; username: string; firstName: string | null; lastName: string | null }>;
}

/**
 * Teams such as "Rack B engineers": the access limits set on a group apply to every Member or Viewer in it, on top
 * of their own limits. Owners and admins always have full access, so they are not put in groups.
 */
export function StaffGroups({ staff, onLimits }: { staff: Array<{ userId: string; email: string; role: string }>; onLimits: (g: { id: string; name: string }) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const { data: groups, isLoading, isError } = useQuery({ queryKey: ['staff-groups'], queryFn: () => apiGet<Group[]>('/staff-groups'), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ['staff-groups'] });
  const create = useMutation({
    mutationFn: () => apiPost('/staff-groups', { name: name.trim() }),
    onSuccess: () => {
      setName('');
      refresh();
      toast.success('Group created; now add people and access limits');
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({ mutationFn: (id: string) => apiDelete(`/staff-groups/${id}`), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  const add = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }) => apiPost(`/staff-groups/${id}/members`, { userId }),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e)),
  });
  const drop = useMutation({ mutationFn: ({ id, userId }: { id: string; userId: string }) => apiDelete(`/staff-groups/${id}/members/${userId}`), onSuccess: refresh });
  if (isError) return null;
  const eligible = staff.filter((s) => s.role === 'MEMBER' || s.role === 'VIEWER');

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-1 flex items-center gap-2">
        <UsersRound className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">Groups</h2>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">Give a team the same limits once, e.g. “Rack B engineers: power only in rack B”. Limits apply to Members and Viewers in the group; owners and admins always have full access.</p>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <input id="group-name" aria-label="New group name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New group, e.g. Rack B engineers" maxLength={60} className={cn(inputCls, 'max-w-xs')} />
        <button type="submit" disabled={!name.trim() || create.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
        </button>
      </form>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !groups?.length ? (
        <p className="text-sm text-muted-foreground">No groups yet.</p>
      ) : (
        <ul className="space-y-3">
          {groups.map((g) => {
            const inGroup = new Set(g.members.map((m) => m.id));
            const addable = eligible.filter((s) => !inGroup.has(s.userId));
            return (
              <li key={g.id} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{g.name}</span>
                  <span className={cn('rounded-md px-1.5 py-0.5 text-[11px]', g.policies ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>
                    {g.policies ? `${g.policies} limit${g.policies === 1 ? '' : 's'}` : 'no limits yet'}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <button onClick={() => onLimits({ id: g.id, name: g.name })} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-muted">
                      <Lock className="h-3.5 w-3.5" /> Access limits
                    </button>
                    <button onClick={() => confirm(`Delete the group “${g.name}”? Its people keep only their own limits.`) && remove.mutate(g.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Delete ${g.name}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {g.members.map((m) => (
                    <span key={m.id} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs">
                      {[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}
                      <button onClick={() => drop.mutate({ id: g.id, userId: m.id })} aria-label={`Remove ${m.email} from ${g.name}`} className="text-muted-foreground hover:text-red-400">
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {addable.length > 0 && (
                    <select
                      id={`group-add-${g.id}`}
                      aria-label={`Add someone to ${g.name}`}
                      value=""
                      onChange={(e) => e.target.value && add.mutate({ id: g.id, userId: e.target.value })}
                      className="rounded-full border border-dashed border-border bg-transparent px-2 py-0.5 text-xs text-muted-foreground"
                    >
                      <option value="">+ add person</option>
                      {addable.map((s) => (
                        <option key={s.userId} value={s.userId}>
                          {s.email} ({s.role.toLowerCase()})
                        </option>
                      ))}
                    </select>
                  )}
                  {!g.members.length && !addable.length && <span className="text-xs text-muted-foreground">Add Members or Viewers to your organization first.</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
