import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'node:crypto'

const mock = vi.hoisted(() => ({
  admin: vi.fn(), cookie: vi.fn(), sdk: vi.fn(), exchange: vi.fn(), password: vi.fn(),
  rpc: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), network: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@supabase/supabase-js', () => ({ createClient: mock.sdk }))
vi.mock('@/lib/supabase/admin', () => ({ getAdminClient: mock.admin }))
vi.mock('@/lib/supabase/server', () => ({ createClient: mock.cookie }))

import { POST } from '@/app/api/privacy/delete-my-data/route'
import { completeDeletionOAuth, startDeletionOAuth } from '@/lib/auth/account-deletion'

const uid = 'c37d75c1-06d4-42b9-a693-96b046cb4901'
const other = '44e952d5-81c2-4125-a081-49b0b3f7f8d2'
const challengeId = 'cdaeb2dd-85ee-4aa4-bd69-6a6e7dbcd03a'
const verifier = 'synthetic-server-pkce-verifier'
const origin = 'https://www.askstocmed.com'
const user = (provider: string, id = uid) => ({
  id, email: 'fixture@example.invalid', identities: [{ provider }],
})
const session = (overrides: Record<string, unknown> = {}) => ({
  user: user('apple'), provider_refresh_token: 'fixture-apple-refresh', ...overrides,
})

function request(body: Record<string, unknown>, contentType = 'application/json') {
  return new NextRequest(`${origin}/api/privacy/delete-my-data`, {
    method: 'POST', headers: { 'content-type': contentType }, body: JSON.stringify(body),
  })
}

describe('patient deletion on the trusted server', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-anon')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin)
    vi.stubEnv('APPLE_OAUTH_CLIENT_ID', 'com.askstocmed.patient.web')
    vi.stubEnv('APPLE_OAUTH_CLIENT_SECRET', 'fixture-secret')
    vi.stubGlobal('fetch', mock.network)
    const query = {
      delete: () => query, eq: () => query, gt: () => query, select: () => query,
      lte: async () => ({ error: null }), maybeSingle: mock.maybeSingle, insert: mock.insert,
    }
    mock.admin.mockReturnValue({ from: () => query, rpc: mock.rpc })
    mock.cookie.mockReturnValue({
      auth: { getUser: async () => ({ data: { user: user('email') } }) },
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'patient' } }) }) }),
      }),
    })
    mock.rpc.mockImplementation(async (name: string) =>
      ({ data: name === 'matches_account_deletion_oauth' ? true : { deleted: true }, error: null }))
    mock.sdk.mockReturnValue({ auth: { exchangeCodeForSession: mock.exchange, signInWithPassword: mock.password } })
    mock.exchange.mockResolvedValue({ data: { session: session() }, error: null })
    mock.maybeSingle.mockResolvedValue({ data: { user_id: uid, provider: 'apple', pkce_verifier: verifier, native: true } })
    mock.network.mockResolvedValue(new Response(null, { status: 200 }))
    mock.insert.mockResolvedValue({ error: null })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

  it('requires JSON confirmation and a fresh password for the same authenticated account', async () => {
    expect((await POST(request({ confirm: true }, 'text/plain'))).status).toBe(415)
    expect((await POST(request({ password: 'fixture-password' }))).status).toBe(400)
    mock.password.mockResolvedValueOnce({ data: { session: { user: user('email', other) } } })
    expect((await POST(request({ confirm: true, password: 'fixture-password' }))).status).toBe(401)
    expect(mock.rpc).not.toHaveBeenCalled()
    mock.password.mockResolvedValueOnce({ data: { session: { user: user('email') } } })
    expect(await (await POST(request({ confirm: true, password: 'fixture-password' }))).json()).toEqual({ deleted: true })
    expect(mock.rpc).toHaveBeenCalledWith('erase_patient_account', { p_user_id: uid })
  })

  it('stores a server-only verifier and starts Apple with a bound callback and PKCE challenge', async () => {
    const start = await startDeletionOAuth(uid, 'apple', true, new URL(origin))
    expect(start).not.toBeNull()
    const authorization = new URL(start!.authorizationUrl)
    const saved = mock.insert.mock.calls[0][0]
    expect(saved).toMatchObject({ id: start!.id, user_id: uid, provider: 'apple', native: true })
    expect(authorization.origin + authorization.pathname).toBe('https://fixture.supabase.co/auth/v1/authorize')
    expect(authorization.searchParams.get('redirect_to')).toBe(`${origin}/auth-callback?delete_account=${start!.id}`)
    expect(authorization.searchParams.get('code_challenge')).toBe(createHash('sha256').update(saved.pkce_verifier).digest('base64url'))
    expect(authorization.searchParams.get('code_challenge_method')).toBe('s256')
    expect(authorization.search).not.toContain(saved.pkce_verifier)
  })

  const returned = () => completeDeletionOAuth(new URL(`${origin}/auth-callback?delete_account=${challengeId}&code=fixture-code`))

  it('verifies the provider before exchanging the fresh code, revokes Apple, and then deletes', async () => {
    const response = await returned()
    expect(response.headers.get('location')).toBe(`com.askstocmed.patient://auth-callback?deletion=deleted&id=${challengeId}`)
    expect(mock.rpc).toHaveBeenNthCalledWith(1, 'matches_account_deletion_oauth', {
      p_auth_code: 'fixture-code', p_user_id: uid, p_provider: 'apple',
      p_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    expect(JSON.parse(mock.sdk.mock.calls[0][2].auth.storage.getItem('stocmed-delete-account-code-verifier'))).toBe(verifier)
    expect(mock.network.mock.calls[0][0]).toBe('https://appleid.apple.com/auth/revoke')
    expect(Object.fromEntries(mock.network.mock.calls[0][1].body)).toEqual({
      client_id: 'com.askstocmed.patient.web', client_secret: 'fixture-secret',
      token: 'fixture-apple-refresh', token_type_hint: 'refresh_token',
    })
    expect(mock.rpc).toHaveBeenNthCalledWith(2, 'erase_patient_account', { p_user_id: uid })
    expect(mock.network.mock.invocationCallOrder[0]).toBeLessThan(mock.rpc.mock.invocationCallOrder[1])
  })

  it('never sends another provider’s token to Apple or deletes an account on a mismatched callback', async () => {
    mock.rpc.mockResolvedValueOnce({ data: false })
    expect((await returned()).headers.get('location')).toContain('reauth-failed')
    expect(mock.exchange).not.toHaveBeenCalled()
    mock.exchange.mockResolvedValueOnce({ data: { session: session({ user: user('apple', other) }) } })
    expect((await returned()).headers.get('location')).toContain('reauth-failed')
    expect(mock.network).not.toHaveBeenCalled()
    expect(mock.rpc.mock.calls.flat()).not.toContain('erase_patient_account')
  })

  it('requires a successful token revocation when Apple returns a token', async () => {
    mock.network.mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect((await returned()).headers.get('location')).toContain('deletion=retry')
    expect(mock.rpc.mock.calls.flat()).not.toContain('erase_patient_account')
  })

  it('supports Apple manual revocation after account erasure if no token is returned', async () => {
    mock.exchange.mockResolvedValueOnce({ data: { session: session({ provider_refresh_token: null }) } })
    expect((await returned()).headers.get('location')).toContain('deletion=apple-manual')
    expect(mock.network).not.toHaveBeenCalled()
    expect(mock.rpc).toHaveBeenLastCalledWith('erase_patient_account', { p_user_id: uid })
  })

  it('refuses expired or consumed callbacks before the token exchange', async () => {
    mock.maybeSingle.mockResolvedValueOnce({ data: null })
    expect((await returned()).headers.get('location')).toContain('reauth-failed')
    expect(mock.sdk).not.toHaveBeenCalled()
    expect(mock.rpc).not.toHaveBeenCalled()
  })
})
