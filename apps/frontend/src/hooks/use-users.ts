'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import { toast } from 'sonner';

export type UserRole = 'SUPER_ADMIN' | 'ORG_ADMIN' | 'OPERATOR' | 'VIEWER';
export type MemberRole = 'ORG_ADMIN' | 'OPERATOR' | 'VIEWER';

export interface User {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  displayName?: string;
  avatarUrl?: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrgMember {
  userId: string;
  orgId: string;
  role: MemberRole;
  user: Pick<User, 'id' | 'email' | 'firstName' | 'lastName' | 'displayName' | 'avatarUrl'>;
  joinedAt: string;
}

export interface UserFilters {
  search?: string;
  role?: UserRole;
  isActive?: boolean;
  page?: number;
  limit?: number;
}

export interface CreateUserDto {
  email: string;
  firstName?: string;
  lastName?: string;
  role?: UserRole;
  password?: string;
}

export interface UpdateUserDto {
  firstName?: string;
  lastName?: string;
  displayName?: string;
  role?: UserRole;
  isActive?: boolean;
}

export interface InviteMemberDto {
  email: string;
  role: MemberRole;
}

export function useUsers(params: UserFilters = {}) {
  return useQuery({
    queryKey: ['users', params],
    queryFn: () =>
      apiGet<{ items: User[]; total: number; page: number; totalPages: number }>(
        '/users',
        params as Record<string, unknown>,
      ),
    staleTime: 30_000,
  });
}

export function useUser(id: string) {
  return useQuery({
    queryKey: ['user', id],
    queryFn: () => apiGet<User>(`/users/${id}`),
    enabled: !!id,
    staleTime: 30_000,
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateUserDto) => apiPost<User>('/users', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      toast.success('User created successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to create user: ${error.message}`);
    },
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateUserDto }) =>
      apiPatch<User>(`/users/${id}`, data),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['user', variables.id] });
      toast.success('User updated successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to update user: ${error.message}`);
    },
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/users/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      toast.success('User deleted successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to delete user: ${error.message}`);
    },
  });
}

export function useOrgMembers(orgId: string) {
  return useQuery({
    queryKey: ['org-members', orgId],
    queryFn: () =>
      apiGet<{ items: OrgMember[]; total: number }>(`/organizations/${orgId}/members`),
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

export function useInviteMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orgId, data }: { orgId: string; data: InviteMemberDto }) =>
      apiPost<OrgMember>(`/organizations/${orgId}/members`, data),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['org-members', variables.orgId] });
      toast.success('Member invited successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to invite member: ${error.message}`);
    },
  });
}

export function useRemoveMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orgId, userId }: { orgId: string; userId: string }) =>
      apiDelete<void>(`/organizations/${orgId}/members/${userId}`),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['org-members', variables.orgId] });
      toast.success('Member removed successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to remove member: ${error.message}`);
    },
  });
}

export function useUpdateMemberRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      orgId,
      userId,
      role,
    }: {
      orgId: string;
      userId: string;
      role: MemberRole;
    }) => apiPatch<OrgMember>(`/organizations/${orgId}/members/${userId}`, { role }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['org-members', variables.orgId] });
      toast.success('Member role updated successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to update member role: ${error.message}`);
    },
  });
}
