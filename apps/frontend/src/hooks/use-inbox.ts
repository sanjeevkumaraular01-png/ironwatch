import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';

export interface InboxItem {
  id: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  assetId: string | null;
  assetHostname: string | null;
  link: string | null;
  createdAt: string;
  read: boolean;
}
interface InboxPage {
  items: InboxItem[];
  more: boolean;
  unread: number;
}

/** Notification center: newest first, pages back with "Show older". */
export function useInbox(filter: { unread?: boolean; severity?: string } = {}, limit = 30) {
  return useInfiniteQuery({
    queryKey: ['inbox', 'list', filter, limit],
    queryFn: ({ pageParam }) =>
      apiGet<InboxPage>('/inbox', { limit, ...(pageParam && { before: pageParam }), ...(filter.unread && { unread: 'true' }), ...(filter.severity && { severity: filter.severity }) }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => (last.more && last.items.length ? last.items[last.items.length - 1].createdAt : undefined),
    refetchInterval: 60_000,
  });
}

export function useUnreadCount() {
  return useQuery({ queryKey: ['inbox', 'unread'], queryFn: () => apiGet<{ unread: number }>('/inbox/unread'), refetchInterval: 30_000, select: (d) => d.unread });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost<{ unread: number }>(`/inbox/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inbox'] }),
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ unread: number }>('/inbox/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inbox'] }),
  });
}
