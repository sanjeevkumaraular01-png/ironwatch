'use client';

import { useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth.store';
import { refreshSession } from '@/lib/api';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

// A relative API URL (e.g. "/api/v1" behind nginx) means the socket lives on the page's own origin.
function socketUrl(): string {
  return API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin;
}

let socketInstance: Socket | null = null;
/** Last time a refused socket renewed the session and tried again (at most once a minute) */
let lastRenewal = 0;

export function useSocket() {
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const currentOrgId = useAuthStore((s) => s.currentOrgId);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      if (socketInstance) {
        socketInstance.disconnect();
        socketInstance = null;
      }
      return;
    }

    if (!socketInstance) {
      // Signed in by the session cookie (the page holds no token, IW-AUD-008)
      socketInstance = io(socketUrl(), {
        withCredentials: true,
        query: { orgId: currentOrgId },
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 2000,
      });
    }

    socketRef.current = socketInstance;

    socketInstance.on('connect', () => {
      console.log('[Socket] Connected:', socketInstance?.id);
    });

    socketInstance.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason);
      // The server refuses a socket whose 15-minute access cookie ran out: renew it once and reconnect
      if (reason === 'io server disconnect' && Date.now() - lastRenewal > 60_000) {
        lastRenewal = Date.now();
        void refreshSession().then((ok) => {
          if (ok) socketInstance?.connect();
        });
      }
    });

    socketInstance.on('asset:update', (data: { assetId: string; changes: Record<string, unknown> }) => {
      queryClient.invalidateQueries({ queryKey: ['assets'] });
      queryClient.invalidateQueries({ queryKey: ['asset', data.assetId] });
    });

    socketInstance.on('asset:status', (data: { assetId: string; status: string }) => {
      queryClient.invalidateQueries({ queryKey: ['assets'] });
      queryClient.invalidateQueries({ queryKey: ['asset', data.assetId] });
      queryClient.invalidateQueries({ queryKey: ['asset-stats'] });
    });

    socketInstance.on('alert:new', () => {
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
      queryClient.invalidateQueries({ queryKey: ['inbox'] });
      queryClient.invalidateQueries({ queryKey: ['alert-stats'] });
    });

    socketInstance.on('alert:acknowledged', () => {
      queryClient.invalidateQueries({ queryKey: ['alerts'] });
    });

    socketInstance.on('discovery:progress', () => {
      queryClient.invalidateQueries({ queryKey: ['discovery-jobs'] });
    });

    socketInstance.on('firmware:update', () => {
      queryClient.invalidateQueries({ queryKey: ['firmware'] });
    });

    // A newer BMC reading arrived in the background: pages showing the older one fetch it
    socketInstance.on('bmc:refreshed', (data: { assetId: string; kind: string }) => {
      const keys: Record<string, string[]> = { sensors: ['asset-sensors'], sel: ['asset-sel'], status: ['ipmi-status'], power: ['ipmi-status'] };
      for (const k of keys[data.kind] ?? []) queryClient.invalidateQueries({ queryKey: [k, data.assetId] });
    });

    // A power command that the BMC confirmed after the page had already been told "sent"
    socketInstance.on('bmc:power', (data: { assetId: string; action: string; success: boolean; message: string }) => {
      const what = data.action.replace(/^power_/, 'power ').replace(/_/g, ' ');
      if (data.success) toast.success(`BMC confirmed: ${what}`);
      else toast.error(`Power command failed: ${data.message}`);
      queryClient.invalidateQueries({ queryKey: ['asset', data.assetId] });
      queryClient.invalidateQueries({ queryKey: ['ipmi-status', data.assetId] });
    });

    socketInstance.on('maintenance:changed', () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance'] });
    });

    socketInstance.on('metrics:update', (data: { assetId: string }) => {
      queryClient.invalidateQueries({ queryKey: ['asset-metrics', data.assetId] });
      queryClient.invalidateQueries({ queryKey: ['asset', data.assetId] });
    });

    return () => {
      if (socketInstance) {
        socketInstance.off('asset:update');
        socketInstance.off('asset:status');
        socketInstance.off('alert:new');
        socketInstance.off('alert:acknowledged');
        socketInstance.off('discovery:progress');
        socketInstance.off('firmware:update');
        socketInstance.off('bmc:refreshed');
        socketInstance.off('bmc:power');
        socketInstance.off('metrics:update');
        socketInstance.off('maintenance:changed');
      }
    };
  }, [isAuthenticated, currentOrgId, queryClient]);

  const emit = useCallback((event: string, data?: unknown) => {
    socketRef.current?.emit(event, data);
  }, []);

  const subscribe = useCallback((event: string, handler: (...args: unknown[]) => void) => {
    socketRef.current?.on(event, handler);
    return () => {
      socketRef.current?.off(event, handler);
    };
  }, []);

  return {
    socket: socketRef.current,
    emit,
    subscribe,
    isConnected: socketRef.current?.connected ?? false,
  };
}
