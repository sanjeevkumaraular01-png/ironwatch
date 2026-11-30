'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch } from '@/lib/api';
import { useCurrentOrg, useCurrentUser } from '@/stores/auth.store';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import * as Dialog from '@radix-ui/react-dialog';
import * as Avatar from '@radix-ui/react-avatar';
import * as Switch from '@radix-ui/react-switch';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  Users,
  UserPlus,
  Mail,
  Shield,
  X,
  Loader2,
  MoreVertical,
  Check,
  Ban,
  Lock,
  Link2,
} from 'lucide-react';
import { AccessLimitsDialog } from '@/components/users/access-limits';
import { StaffGroups } from '@/components/users/staff-groups';
import { InviteLink, InviteLinkDialog } from '@/components/users/invite-link-dialog';
import { AxiosError } from 'axios';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

interface OrgUser {
  id: string;
  userId: string;
  email: string;
  username: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' | 'CUSTOMER';
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  mfaEnabled: boolean;
  lastLoginAt?: string;
  joinedAt: string;
}

const ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
type Role = typeof ROLES[number];

const roleColors: Record<string, string> = {
  CUSTOMER: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  OWNER: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
  ADMIN: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  MEMBER: 'bg-green-500/10 text-green-600 dark:text-green-400',
  VIEWER: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
};

const inviteSchema = z.object({
  email: z.string().email('Invalid email address'),
  role: z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']),
});
type InviteFormData = z.infer<typeof inviteSchema>;

/** The server's own explanation of a failed request. */
const serverReason = (err: unknown) => {
  const m = err instanceof AxiosError ? ((err.response?.data as { errors?: string[] } | undefined)?.errors?.[0] ?? (err.response?.data as { message?: string | string[] } | undefined)?.message) : undefined;
  return (Array.isArray(m) ? m[0] : m) ?? (err instanceof Error ? err.message : 'unknown error');
};

export default function UsersPage() {
  const [limitsFor, setLimitsFor] = useState<{ userId?: string; groupId?: string; email: string; role: string } | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteLink, setInviteLink] = useState<InviteLink | null>(null);
  const [search, setSearch] = useState('');
  const qc = useQueryClient();
  const currentOrg = useCurrentOrg();
  const currentUser = useCurrentUser();

  const { data: usersData, isLoading } = useQuery({
    queryKey: ['org-users', currentOrg?.id, search],
    queryFn: async () => {
      const raw = await apiGet<{ items: Array<{
        id: string; userId: string; role: string; isActive: boolean; createdAt?: string; joinedAt?: string;
        user: { id: string; email: string; username: string; firstName?: string; lastName?: string; avatarUrl?: string; lastLoginAt?: string; isActive: boolean; mfaEnabled?: boolean; invitePending?: boolean };
      }> }>(`/organizations/${currentOrg!.id}/members`, search ? { search } : undefined);
      const items: OrgUser[] = (raw.items ?? []).map((m) => ({
        id: m.id,
        userId: m.user?.id ?? m.userId,
        email: m.user?.email ?? '',
        username: m.user?.username ?? '',
        firstName: m.user?.firstName,
        lastName: m.user?.lastName,
        avatarUrl: m.user?.avatarUrl,
        role: m.role as OrgUser['role'],
        status: m.user?.invitePending ? 'PENDING' : m.user?.isActive ? 'ACTIVE' : 'SUSPENDED',
        mfaEnabled: m.user?.mfaEnabled ?? false,
        lastLoginAt: m.user?.lastLoginAt,
        joinedAt: m.joinedAt ?? m.createdAt ?? '',
      }));
      return { items };
    },
    enabled: !!currentOrg?.id,
    staleTime: 30_000,
  });

  const inviteUser = useMutation({
    mutationFn: (data: InviteFormData) =>
      apiPost<{ invite: { token: string; expiresAt: string; emailed: boolean } | null }>(`/organizations/${currentOrg?.id}/members`, data),
    onSuccess: (res, data) => {
      qc.invalidateQueries({ queryKey: ['org-users', currentOrg?.id] });
      setInviteOpen(false);
      form.reset();
      // Someone new gets a link to choose their password; an existing account is simply added
      if (res?.invite) setInviteLink({ email: data.email, ...res.invite });
      else toast.success(`${data.email} already had an IronWatch account and was added`);
    },
    onError: (err) => toast.error(`Invite failed: ${serverReason(err)}`),
  });

  const renewLink = useMutation({
    mutationFn: (u: OrgUser) => apiPost<{ token: string; expiresAt: string; emailed: boolean }>(`/organizations/${currentOrg?.id}/members/${u.userId}/invite-link`),
    onSuccess: (res, u) => setInviteLink({ email: u.email, ...res }),
    onError: (err) => toast.error(serverReason(err)),
  });

  // For someone who has a password and lost it: a one-time link to choose a new one (nobody here learns it)
  const resetLink = useMutation({
    mutationFn: (u: OrgUser) => apiPost<{ token: string; expiresAt: string; emailed: boolean }>(`/organizations/${currentOrg?.id}/members/${u.userId}/reset-link`),
    onSuccess: (res, u) => setInviteLink({ email: u.email, kind: 'reset', ...res }),
    onError: (err) => toast.error(serverReason(err)),
  });

  const updateRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      apiPatch<void>(`/organizations/${currentOrg?.id}/members/${userId}/role`, { role }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-users'] });
      toast.success('Role updated');
    },
    onError: () => toast.error('Failed to update role'),
  });

  const toggleStatus = useMutation({
    mutationFn: ({ userId, status }: { userId: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      apiPatch<void>(`/users/${userId}`, { isActive: status === 'ACTIVE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-users'] });
      toast.success('User status updated');
    },
    onError: () => toast.error('Failed to update status'),
  });

  const form = useForm<InviteFormData>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { role: 'MEMBER' },
  });

  const users = usersData?.items ?? [];

  const initials = (u: OrgUser) =>
    `${u.firstName?.[0] ?? ''}${u.lastName?.[0] ?? ''}`.toUpperCase() || u.username?.[0]?.toUpperCase() || '?';

  return (
    <div className="space-y-5">
      <InviteLinkDialog invite={inviteLink} onClose={() => setInviteLink(null)} />
      <AccessLimitsDialog user={limitsFor} onClose={() => setLimitsFor(null)} />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Users</h1>
          <p className="text-sm text-muted-foreground">
            {users.length} member{users.length !== 1 ? 's' : ''} in your organization
          </p>
        </div>
        <Dialog.Root open={inviteOpen} onOpenChange={setInviteOpen}>
          <Dialog.Trigger asChild>
            <button className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              <UserPlus className="h-4 w-4" />
              Invite User
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-6 shadow-xl">
              <div className="mb-5 flex items-center justify-between">
                <Dialog.Title className="text-lg font-semibold">Invite User</Dialog.Title>
                <Dialog.Close asChild>
                  <button className="rounded-md p-1 text-muted-foreground hover:bg-accent"><X className="h-4 w-4" /></button>
                </Dialog.Close>
              </div>
              <form onSubmit={form.handleSubmit((d) => inviteUser.mutate(d))} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Email Address</label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      {...form.register('email')}
                      type="email"
                      placeholder="user@company.com"
                      className="w-full rounded-lg border border-border bg-background pl-9 pr-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  {form.formState.errors.email && (
                    <p className="text-xs text-red-500">{form.formState.errors.email.message}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Role</label>
                  <select {...form.register('role')} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none">
                    {ROLES.map((r) => (
                      <option key={r} value={r}>{r.charAt(0) + r.slice(1).toLowerCase()}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Admin: full access. Member: manage assets. Viewer: read-only.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Someone new gets a one-time link to choose their own password; you can copy it or send it on WhatsApp.
                  </p>
                </div>
                <div className="flex justify-end gap-3 pt-2">
                  <Dialog.Close asChild>
                    <button type="button" className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">Cancel</button>
                  </Dialog.Close>
                  <button
                    type="submit"
                    disabled={inviteUser.isPending}
                    className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                  >
                    {inviteUser.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Invite
                  </button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>

      {/* Search */}
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search users by name, email..."
        className="w-full max-w-sm rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
      />

      {isLoading ? (
        <PageLoader />
      ) : users.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No users found"
          description="Invite team members to collaborate."
          action={
            <button onClick={() => setInviteOpen(true)} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              <UserPlus className="h-4 w-4" />
              Invite User
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">User</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Role</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">MFA</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Last Login</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Joined</th>
                <th className="px-4 py-3 text-right font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-accent/30 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar.Root className="h-8 w-8 overflow-hidden rounded-full">
                        <Avatar.Image src={user.avatarUrl ?? ''} />
                        <Avatar.Fallback className="flex h-full w-full items-center justify-center bg-primary/10 text-xs font-semibold text-primary">
                          {initials(user)}
                        </Avatar.Fallback>
                      </Avatar.Root>
                      <div>
                        <p className="font-medium text-foreground">
                          {user.firstName && user.lastName
                            ? `${user.firstName} ${user.lastName}`
                            : user.username}
                        </p>
                        <p className="text-xs text-muted-foreground">{user.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${roleColors[user.role]}`}>
                      {user.role}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Switch.Root
                        checked={user.status === 'ACTIVE'}
                        disabled={user.userId === currentUser?.id}
                        title={user.userId === currentUser?.id ? 'You cannot deactivate your own account' : undefined}
                        onCheckedChange={(checked) =>
                          toggleStatus.mutate({ userId: user.userId, status: checked ? 'ACTIVE' : 'SUSPENDED' })
                        }
                        className="relative h-5 w-9 rounded-full bg-muted data-[state=checked]:bg-green-500 transition-colors outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Switch.Thumb className="block h-4 w-4 rounded-full bg-white shadow transition-transform translate-x-0.5 data-[state=checked]:translate-x-4.5" />
                      </Switch.Root>
                      <span className={`text-xs ${user.status === 'ACTIVE' ? 'text-green-500' : user.status === 'SUSPENDED' ? 'text-red-500' : 'text-yellow-500'}`}>
                        {user.status === 'PENDING' ? 'INVITED' : user.status}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {user.mfaEnabled ? (
                      <span className="flex items-center gap-1 text-xs text-green-500">
                        <Shield className="h-3.5 w-3.5" /> Enabled
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">Disabled</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {user.lastLoginAt && !isNaN(Date.parse(user.lastLoginAt)) ? format(new Date(user.lastLoginAt), 'MMM d, yyyy') : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {user.joinedAt && !isNaN(Date.parse(user.joinedAt)) ? format(new Date(user.joinedAt), 'MMM d, yyyy') : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button className="rounded-md p-1.5 text-muted-foreground hover:bg-accent transition-colors">
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content className="z-50 min-w-[160px] rounded-lg border border-border bg-popover p-1 shadow-lg" align="end">
                          {user.status === 'PENDING' && (
                            <>
                              <DropdownMenu.Item
                                className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent cursor-pointer"
                                onSelect={() => renewLink.mutate(user)}
                              >
                                <Link2 className="h-3.5 w-3.5" /> New invitation link
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="my-1 h-px bg-border" />
                            </>
                          )}
                          {user.status === 'ACTIVE' && user.role !== 'CUSTOMER' && (
                            <>
                              <DropdownMenu.Item
                                className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent cursor-pointer"
                                onSelect={() => resetLink.mutate(user)}
                              >
                                <Link2 className="h-3.5 w-3.5" /> Password reset link
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="my-1 h-px bg-border" />
                            </>
                          )}
                          {(user.role === 'MEMBER' || user.role === 'VIEWER') && (
                            <>
                              <DropdownMenu.Item
                                className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent cursor-pointer"
                                onSelect={() => setLimitsFor({ userId: user.userId, email: user.email, role: user.role })}
                              >
                                <Lock className="h-3.5 w-3.5" /> Access limits…
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="my-1 h-px bg-border" />
                            </>
                          )}
                          {user.role !== 'CUSTOMER' && <DropdownMenu.Label className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Change Role</DropdownMenu.Label>}
                          {(user.role === 'CUSTOMER' ? [] : ROLES).map((role) => (
                            <DropdownMenu.Item
                              key={role}
                              className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent cursor-pointer"
                              onSelect={() => updateRole.mutate({ userId: user.userId, role })}
                            >
                              {user.role === role && <Check className="h-3.5 w-3.5 text-primary" />}
                              <span className={user.role === role ? '' : 'pl-5'}>
                                {role.charAt(0) + role.slice(1).toLowerCase()}
                              </span>
                            </DropdownMenu.Item>
                          ))}
                          <DropdownMenu.Separator className="my-1 h-px bg-border" />
                          <DropdownMenu.Item
                            className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-red-500 outline-none hover:bg-red-500/10 cursor-pointer"
                            onSelect={() =>
                              toggleStatus.mutate({
                                userId: user.userId,
                                status: user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                              })
                            }
                          >
                            <Ban className="h-3.5 w-3.5" />
                            {user.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StaffGroups staff={users} onLimits={(g) => setLimitsFor({ groupId: g.id, email: g.name, role: 'group' })} />
    </div>
  );
}
