import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { api } from '@/lib/api';

export interface User {
  id: string;
  email: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  role: string;
}

export interface AuthState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  currentOrgId: string | null;
  organizations: Organization[];
  isAuthenticated: boolean;
  isLoading: boolean;
  /** true once the persisted state has been read from localStorage (always false during SSR) */
  hasHydrated: boolean;

  setHasHydrated: (value: boolean) => void;
  setAuth: (user: User, accessToken: string, refreshToken: string, organizations: Organization[]) => void;
  setCurrentOrg: (orgId: string) => void;
  clearAuth: () => void;
  updateUser: (user: Partial<User>) => void;
  setLoading: (loading: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      currentOrgId: null,
      organizations: [],
      isAuthenticated: false,
      isLoading: false,
      hasHydrated: false,

      setHasHydrated: (value) => set({ hasHydrated: value }),

      setAuth: (user, accessToken, refreshToken, organizations) => {
        // Store tokens in localStorage for axios interceptor
        if (typeof window !== 'undefined') {
          localStorage.setItem('access_token', accessToken);
          localStorage.setItem('refresh_token', refreshToken);
          if (organizations[0]?.id) {
            localStorage.setItem('org_id', organizations[0].id);
          }
        }

        set({
          user,
          accessToken,
          refreshToken,
          organizations,
          currentOrgId: organizations[0]?.id || null,
          isAuthenticated: true,
        });
      },

      setCurrentOrg: (orgId) => {
        if (typeof window !== 'undefined') {
          localStorage.setItem('org_id', orgId);
        }
        set({ currentOrgId: orgId });
      },

      clearAuth: async () => {
        try {
          await api.post('/auth/logout');
        } catch {
          // Ignore logout errors
        }

        if (typeof window !== 'undefined') {
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          localStorage.removeItem('org_id');
        }

        set({
          user: null,
          accessToken: null,
          refreshToken: null,
          currentOrgId: null,
          organizations: [],
          isAuthenticated: false,
        });
      },

      updateUser: (userUpdate) => {
        const current = get().user;
        if (current) {
          set({ user: { ...current, ...userUpdate } });
        }
      },

      setLoading: (loading) => set({ isLoading: loading }),
    }),
    {
      name: 'nexusbmc-auth',
      storage: createJSONStorage(() => localStorage),
      // accessToken is not persisted in this store; the API client keeps it under
      // "access_token". Restore it on hydration so the live-update socket reconnects
      // after a page reload instead of staying off until the next login.
      merge: (persisted, current) => {
        const merged = { ...current, ...(persisted as Partial<AuthState>) };
        if (merged.isAuthenticated && !merged.accessToken) {
          try {
            const token = localStorage.getItem('access_token');
            if (token && token !== 'undefined' && token !== 'null') merged.accessToken = token;
          } catch {
            // storage unavailable: the socket stays off until the next login
          }
        }
        return merged;
      },
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
      partialize: (state) => ({
        user: state.user,
        currentOrgId: state.currentOrgId,
        organizations: state.organizations,
        isAuthenticated: state.isAuthenticated,
      }),
    },
  ),
);

export const useCurrentUser = () => useAuthStore((state) => state.user);
export const useCurrentOrg = () => {
  const { currentOrgId, organizations } = useAuthStore();
  return organizations.find((o) => o.id === currentOrgId) || organizations[0] || null;
};
export const useIsAuthenticated = () => useAuthStore((state) => state.isAuthenticated);
