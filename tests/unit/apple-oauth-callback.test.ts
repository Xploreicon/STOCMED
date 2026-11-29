import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}))
const maybeSingle = vi.hoisted(() => vi.fn())
const getAdminClient = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ getAdminClient }))

vi.mock('@/lib/auth/account-deletion', () => ({ completeDeletionOAuth: vi.fn() }))

import { GET } from '@/app/(auth)/auth-callback/route'

const origin = 'https://www.askstocmed.com'
const callback = (query: string) => GET(new Request(`${origin}/auth-callback?${query}`))

describe('hosted Apple OAuth callback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.exchangeCodeForSession.mockResolvedValue({
      data: {
        session: {
          user: {
            id: 'synthetic-apple-user',
            email: 'fixture@privaterelay.appleid.com',
            identities: [{ provider: 'apple' }],
            user_metadata: { role: 'pharmacy' },
          },
        },
      },
      error: null,
    })
  })

  it('requires profile completion for a new Apple account with a relay address and no name', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null })
    const response = await callback('code=fixture&next=/dashboard')
    expect(response.headers.get('location')).toBe(`${origin}/complete-profile`)
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('fixture')
    expect(auth.updateUser).not.toHaveBeenCalled()
  })

  it.each([
    ['patient', '/dashboard'],
    ['pharmacy', '/pharmacy/dashboard'],
  ])('uses the persisted %s role', async (role, pathname) => {
    maybeSingle.mockResolvedValue({ data: { role }, error: null })
    auth.updateUser.mockResolvedValue({ error: null })
    const response = await callback('code=fixture')
    expect(response.headers.get('location')).toBe(origin + pathname)
  })

  it('refuses pharmacy onboarding without deleting the Apple identity', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null })
    const response = await callback('code=fixture&onboardingRole=pharmacy')
    expect(response.headers.get('location')).toBe(`${origin}/login?error=pharmacy_oauth_signup_not_allowed`)
    expect(auth.signOut).toHaveBeenCalledOnce()
    expect(getAdminClient).not.toHaveBeenCalled()
  })

  it('fails closed if the persisted role cannot be read', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: new Error('unavailable') })
    const response = await callback('code=fixture')
    expect(response.headers.get('location')).toBe(`${origin}/login?error=profile_lookup_failed`)
    expect(auth.signOut).toHaveBeenCalledOnce()
  })

  it('returns a retry message after provider cancellation', async () => {
    const response = await callback('error=access_denied')
    expect(response.headers.get('location')).toBe(`${origin}/login?error=oauth_callback_failed`)
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled()
  })
})
