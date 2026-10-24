import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig } from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export interface ApiResponse<T = unknown> {
  success: boolean;
  data: T;
  message?: string;
  meta?: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
  timestamp: string;
}

export interface ApiError {
  success: false;
  statusCode: number;
  message: string;
  errors?: string[];
  path: string;
  timestamp: string;
}

// Older builds persisted the literal strings "undefined"/"null"; treat those as absent
function readStorage(key: string): string | null {
  const v = localStorage.getItem(key);
  if (!v || v === 'undefined' || v === 'null') return null;
  return v;
}

let isRefreshing = false;
let refreshSubscribers: Array<(token: string) => void> = [];

function subscribeTokenRefresh(cb: (token: string) => void) {
  refreshSubscribers.push(cb);
}

function onTokenRefreshed(token: string) {
  refreshSubscribers.forEach((cb) => cb(token));
  refreshSubscribers = [];
}

const api: AxiosInstance = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
  // Slow BMCs (iDRAC7) need up to 45 s for a Redfish read behind the API
  timeout: 60000,
});

// Request interceptor - attach auth token
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (typeof window !== 'undefined') {
      const token = readStorage('access_token');
      const orgId = readStorage('org_id');

      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      if (orgId) {
        config.headers['X-Organization-Id'] = orgId;
      }
    }
    // File uploads: let the browser set multipart/form-data with its boundary
    // (with the default JSON content type axios would turn the FormData into JSON)
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      config.headers.setContentType?.(false);
      delete (config.headers as Record<string, unknown>)['Content-Type'];
    }
    return config;
  },
  (error) => Promise.reject(error),
);

// Response interceptor - handle token refresh
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    // IronWatch security refused this IP: say so on screen (BlockedBanner) instead of empty pages
    const blocked = error.response?.status === 403 ? (error.response.data as { message?: string; ip?: string; blockedUntil?: string | null } | undefined) : undefined;
    if (blocked?.message?.startsWith('Your IP address is blocked') && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iw-ip-blocked', { detail: { ip: blocked.ip, blockedUntil: blocked.blockedUntil } }));
    }

    // The organization requires 2-step sign-in for owners/admins and this account has not set it up yet
    const code = error.response?.status === 403 ? (error.response.data as { code?: string } | undefined)?.code : undefined;
    if (code === 'MFA_SETUP_REQUIRED' && typeof window !== 'undefined' && window.location.pathname !== '/setup-2fa') {
      window.location.assign('/setup-2fa');
    }

    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve) => {
          subscribeTokenRefresh((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            resolve(api(originalRequest));
          });
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // Backend falls back to the httpOnly refresh_token cookie when the body is empty
        const refreshToken = readStorage('refresh_token');
        const response = await api.post<ApiResponse<{ accessToken: string; refreshToken: string }>>(
          '/auth/refresh',
          refreshToken ? { refreshToken } : {},
        );

        if (!response.data?.data?.accessToken) {
          throw new Error('Refresh did not return an access token');
        }

        const { accessToken, refreshToken: newRefreshToken } = response.data.data;
        localStorage.setItem('access_token', accessToken);
        if (newRefreshToken) {
          localStorage.setItem('refresh_token', newRefreshToken);
        }

        onTokenRefreshed(accessToken);
        isRefreshing = false;

        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return api(originalRequest);
      } catch {
        isRefreshing = false;
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('org_id');

        if (typeof window !== 'undefined') {
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  },
);

export { api };
export default api;

// Helper functions for common operations
export const apiGet = async <T>(url: string, params?: Record<string, unknown>): Promise<T> => {
  const response = await api.get<ApiResponse<T>>(url, { params });
  return response.data.data;
};

export const apiPost = async <T>(url: string, data?: unknown, config?: { timeout?: number }): Promise<T> => {
  const response = await api.post<ApiResponse<T>>(url, data, config);
  return response.data.data;
};

export const apiPatch = async <T>(url: string, data?: unknown): Promise<T> => {
  const response = await api.patch<ApiResponse<T>>(url, data);
  return response.data.data;
};

export const apiPut = async <T>(url: string, data?: unknown): Promise<T> => {
  const response = await api.put<ApiResponse<T>>(url, data);
  return response.data.data;
};

export const apiDelete = async <T>(url: string): Promise<T> => {
  const response = await api.delete<ApiResponse<T>>(url);
  return response.data.data;
};
