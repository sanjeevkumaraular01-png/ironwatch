import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { api, forgetStoredTokens } from '@/lib/api';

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
  currentOrgId: string | null;
  organizations: Organization[];
  isAuthenticated: boolean;
  isLoading: boolean;
  /** true once the persisted state has been read from localStorage (always false during SSR) */
  hasHydrated: boolean;

  setHasHydrated: (value: boolean) => void;
  /** After sign-in: the session itself is in httpOnly cookies the page cannot read (IW-AUD-008) */
  setAuth: (user: User, organizations: Organization[]) => void;
  setCurrentOrg: (orgId: string) => void;
  clearAuth: () => void;
  updateUser: (user: Partial<User>) => void;
  setLoading: (loading: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      currentOrgId: null,
      organizations: [],
      isAuthenticated: false,
      isLoading: false,
      hasHydrated: false,

      setHasHydrated: (value) => set({ hasHydrated: value }),

      setAuth: (user, organizations) => {
        if (typeof window !== 'undefined') {
          forgetStoredTokens();
          if (organizations[0]?.id) {
            localStorage.setItem('org_id', organizations[0].id);
          }
        }

        set({
          user,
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
          forgetStoredTokens();
          localStorage.removeItem('org_id');
        }

        set({
          user: null,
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
