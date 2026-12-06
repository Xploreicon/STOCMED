'use client'

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  isPharmacyFeatureAvailable,
  type PharmacyFeatureKey,
} from '@/lib/pharmacy-features'

type FeatureRecord = {
  feature_key: PharmacyFeatureKey
  is_enabled: boolean
  enabled_at: string | null
  settings: Record<string, unknown>
}

type PharmacyFeaturesContextValue = {
  features: Partial<Record<PharmacyFeatureKey, FeatureRecord>>
  isEnabled: (key: PharmacyFeatureKey) => boolean
  isLoading: boolean
  error: Error | null
  reload: () => void
  queryKey: readonly ['pharmacy-features', string | null]
}

const PharmacyFeaturesContext = createContext<PharmacyFeaturesContextValue>({
  features: {},
  isEnabled: () => false,
  isLoading: true,
  error: null,
  reload: () => {},
  queryKey: ['pharmacy-features', null],
})

export function PharmacyFeaturesProvider({ children, ownerId, initialFeatures }: {
  children: ReactNode
  ownerId: string | null
  initialFeatures?: FeatureRecord[]
}) {
  const queryKey = useMemo(() => ['pharmacy-features', ownerId] as const, [ownerId])
  const { data, isLoading, error, refetch } = useQuery<{ features: FeatureRecord[] }>({
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/pharmacy/features', { signal, cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load pharmacy features')
      return response.json()
    },
    enabled: Boolean(ownerId),
    initialData: initialFeatures ? { features: initialFeatures } : undefined,
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    retry: 1,
  })

  const features = useMemo(
    () => Object.fromEntries((data?.features ?? []).map(feature => [feature.feature_key, feature])),
    [data],
  ) as Partial<Record<PharmacyFeatureKey, FeatureRecord>>

  const value = useMemo<PharmacyFeaturesContextValue>(() => ({
    features,
    isEnabled: key => isPharmacyFeatureAvailable(key) && features[key]?.is_enabled === true,
    isLoading,
    error,
    reload: () => { void refetch() },
    queryKey,
  }), [features, isLoading, error, refetch, queryKey])

  return <PharmacyFeaturesContext.Provider value={value}>{children}</PharmacyFeaturesContext.Provider>
}

export function usePharmacyFeatures() {
  return useContext(PharmacyFeaturesContext)
}
