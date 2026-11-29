export type StocMedRole = 'patient' | 'pharmacy'

export type GoogleOAuthDecision =
  | { kind: 'existing_profile'; role: StocMedRole }
  | { kind: 'onboard_patient' }
  | { kind: 'reject_pharmacy_signup' }

export function decideGoogleOAuthDestination(
  persistedRole: unknown,
  requestedOnboardingRole: unknown,
): GoogleOAuthDecision {
  if (persistedRole === 'patient' || persistedRole === 'pharmacy') {
    return { kind: 'existing_profile', role: persistedRole }
  }
  if (requestedOnboardingRole === 'pharmacy') {
    return { kind: 'reject_pharmacy_signup' }
  }
  return { kind: 'onboard_patient' }
}

const OAUTH_IDENTITY_COMPLETION_ROUTES = new Set([
  '/auth-callback',
  '/auth/native/complete',
  '/auth/native/start',
  '/complete-profile',
  '/account/delete',
  '/api/privacy/delete-my-data',
  '/update-password',
])

export function shouldCompleteOAuthProfile(role: unknown, pathname: string) {
  return role !== 'patient'
    && role !== 'pharmacy'
    && !OAUTH_IDENTITY_COMPLETION_ROUTES.has(pathname)
}
