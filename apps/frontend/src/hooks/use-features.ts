'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch } from '@/lib/api';
import { useCurrentOrg } from '@/stores/auth.store';
import { DEFAULT_FEATURES, type FeatureFlags, type FeatureKey } from '@/lib/features';

interface OrgWithFeatures {
  id: string;
  features?: Partial<FeatureFlags>;
}

/**
 * Which modules are switched on for the current organisation. Shares the Settings page's query,
 * so a change there shows up everywhere. Until the answer arrives the defaults apply, which keeps
 * modules that are off by default from flashing into view.
 */
export function useFeatures(): { features: FeatureFlags; isLoading: boolean; isEnabled: (k: FeatureKey) => boolean } {
  const org = useCurrentOrg();
  const { data, isLoading } = useQuery({
    queryKey: ['org-settings', org?.id],
    queryFn: () => apiGet<OrgWithFeatures>(`/organizations/${org!.id}`),
    enabled: !!org?.id,
    staleTime: 60_000,
  });
  const features = { ...DEFAULT_FEATURES, ...(data?.features ?? {}) };
  return { features, isLoading: !!org?.id && isLoading, isEnabled: (k) => features[k] };
}

export function useSetFeature() {
  const qc = useQueryClient();
  const org = useCurrentOrg();
  return useMutation({
    mutationFn: ({ key, enabled }: { key: FeatureKey; enabled: boolean }) =>
      apiPatch(`/organizations/${org!.id}`, { features: { [key]: enabled } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-settings'] }),
  });
}
