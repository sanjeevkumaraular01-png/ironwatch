'use client';

import { QueryClient, keepPreviousData } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AxiosError } from 'axios';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // API lives on localhost/LAN; never pause on navigator.onLine === false
        networkMode: 'always',
        // Keep showing the last result while filters/pages change instead of flashing a loader
        placeholderData: keepPreviousData,
        staleTime: 30 * 1000, // 30 seconds
        gcTime: 10 * 60 * 1000, // 10 minutes — revisiting a page renders cached data instantly
        retry: (failureCount, error) => {
          if (error instanceof AxiosError) {
            const status = error.response?.status;
            if (status === 401 || status === 403 || status === 404) return false;
          }
          return failureCount < 2;
        },
        refetchOnWindowFocus: false,
      },
      mutations: {
        networkMode: 'always',
        onError: (error) => {
          if (error instanceof AxiosError) {
            const message =
              (error.response?.data as { message?: string })?.message ||
              error.message ||
              'An error occurred';
            toast.error(message);
          } else if (error instanceof Error) {
            toast.error(error.message);
          }
        },
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

export function getQueryClient() {
  if (typeof window === 'undefined') {
    return makeQueryClient();
  }
  if (!browserQueryClient) {
    browserQueryClient = makeQueryClient();
  }
  return browserQueryClient;
}
