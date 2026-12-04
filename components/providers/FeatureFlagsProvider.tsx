'use client';

import { createContext, useContext, type ReactNode } from 'react';

interface FeatureFlags {
  staffedSafetyFlowsEnabled: boolean;
  conciergeEnabled?: boolean;
}

const FeatureFlagsContext = createContext<FeatureFlags>({
  staffedSafetyFlowsEnabled: false,
});

export function FeatureFlagsProvider({
  children,
  staffedSafetyFlowsEnabled,
  conciergeEnabled = false,
}: FeatureFlags & { children: ReactNode }) {
  return (
    <FeatureFlagsContext.Provider value={{ staffedSafetyFlowsEnabled, conciergeEnabled }}>
      {children}
    </FeatureFlagsContext.Provider>
  );
}

export function useFeatureFlags() {
  return useContext(FeatureFlagsContext);
}
