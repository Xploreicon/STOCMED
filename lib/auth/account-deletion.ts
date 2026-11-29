import 'server-only'

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createClient, type Session, type User } from '@supabase/supabase-js'
import { getAdminClient } from '@/lib/supabase/admin'

const storageKey = 'stocmed-delete-account'
const appleRevokeUrl = 'https://appleid.apple.com/auth/revoke'
const callbackScheme = 'com.askstocmed.patient://auth-callback'
const redirectResults = ['deleted', 'apple-manual', 'reauth-failed', 'retry'] as const
type DeletionResult = typeof redirectResults[number]
type Provider = 'apple' | 'google'
type Challenge = { user_id: string; provider: Provider; pkce_verifier: string; native: boolean }

export function deletionProvider(user: Pick<User, 'identities'>): Provider | 'password' {
  if (user.identities?.some(identity => identity.provider === 'apple')) return 'apple'
  if (user.identities?.some(identity => identity.provider === 'google')) return 'google'
  return 'password'
}

function reauthClient(verifier?: string) {
  const storage = new Map<string, string>()
  if (verifier) storage.set(`${storageKey}-code-verifier`, JSON.stringify(verifier))
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: {
      storageKey,
      storage: {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => { storage.set(key, value) },
        removeItem: key => { storage.delete(key) },
      },
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
}

function appleConfig() {
  const clientId = process.env.APPLE_OAUTH_CLIENT_ID
  const clientSecret = process.env.APPLE_OAUTH_CLIENT_SECRET
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

export async function revokeAppleSession(session: Pick<Session, 'provider_token' | 'provider_refresh_token'>) {
  const token = session.provider_refresh_token || session.provider_token
  if (!token) return 'manual'
  const config = appleConfig()
  if (!config) return 'retry'

  try {
    const response = await fetch(appleRevokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        token,
        token_type_hint: session.provider_refresh_token ? 'refresh_token' : 'access_token',
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    return response.ok ? 'revoked' : 'retry'
  } catch {
    return 'retry'
  }
}

export async function eraseVerifiedPatient(userId: string) {
  const admin = getAdminClient()
  if (!admin) return false
  const { data, error } = await (admin.rpc as any)('erase_patient_account', { p_user_id: userId })
  return !error && data?.deleted === true
}

export async function verifyDeletionPassword(user: User, password: string) {
  if (!user.email || !password || password.length > 1024 || deletionProvider(user) !== 'password') return false
  const { data, error } = await reauthClient().auth.signInWithPassword({ email: user.email, password })
  return !error && data.session?.user.id === user.id
}

export async function startDeletionOAuth(userId: string, provider: Provider, native: boolean, requestUrl: URL) {
  const admin = getAdminClient()
  if (!admin || (provider === 'apple' && !appleConfig())) return null
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.NODE_ENV === 'production' ? null : requestUrl.origin)
  if (!site) return null
  const callback = new URL('/auth-callback', site)
  if (callback.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(callback.hostname)) return null

  const id = randomUUID()
  const pkceVerifier = randomBytes(48).toString('base64url')
  callback.searchParams.set('delete_account', id)
  const authorization = new URL('/auth/v1/authorize', process.env.NEXT_PUBLIC_SUPABASE_URL!)
  authorization.searchParams.set('provider', provider)
  authorization.searchParams.set('redirect_to', callback.href)
  authorization.searchParams.set('code_challenge', createHash('sha256').update(pkceVerifier).digest('base64url'))
  authorization.searchParams.set('code_challenge_method', 's256')
  if (provider === 'google') authorization.searchParams.set('prompt', 'select_account')

  const challenges = (admin as any).from('account_deletion_reauth')
  await challenges.delete().lte('expires_at', new Date().toISOString())
  const { error } = await challenges.insert({ id, user_id: userId, provider, native, pkce_verifier: pkceVerifier })
  return error ? null : { id, authorizationUrl: authorization.href }
}

function resultRedirect(requestUrl: URL, result: DeletionResult, native = false, id?: string) {
  const url = native ? new URL(callbackScheme) : new URL('/account/delete', requestUrl.origin)
  url.searchParams.set('deletion', result)
  if (id) url.searchParams.set('id', id)
  return new Response(null, {
    status: 303,
    headers: { Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

export async function completeDeletionOAuth(requestUrl: URL) {
  const id = requestUrl.searchParams.get('delete_account')
  const admin = getAdminClient()
  if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || !admin) {
    return resultRedirect(requestUrl, 'reauth-failed')
  }
  // DELETE + RETURNING makes this challenge single-use even during concurrent callbacks.
  const { data, error } = await (admin as any).from('account_deletion_reauth')
    .delete().eq('id', id).gt('expires_at', new Date().toISOString())
    .select('user_id,provider,pkce_verifier,native').maybeSingle()
  const challenge = data as Challenge | null
  if (error || !challenge) return resultRedirect(requestUrl, 'reauth-failed')

  const finish = (result: DeletionResult) => resultRedirect(requestUrl, result, challenge.native, id)
  const code = requestUrl.searchParams.get('code')
  if (!code || code.length > 4096 || requestUrl.searchParams.has('error')) return finish('reauth-failed')

  const { data: matches, error: matchError } = await (admin.rpc as any)('matches_account_deletion_oauth', {
    p_auth_code: code,
    p_user_id: challenge.user_id,
    p_provider: challenge.provider,
    p_challenge: createHash('sha256').update(challenge.pkce_verifier).digest('base64url'),
  })
  if (matchError || matches !== true) return finish('reauth-failed')

  const { data: exchanged, error: exchangeError } = await reauthClient(challenge.pkce_verifier).auth.exchangeCodeForSession(code)
  const session = exchanged.session
  if (exchangeError || !session || session.user.id !== challenge.user_id
      || deletionProvider(session.user) !== challenge.provider) return finish('reauth-failed')

  const revocation = challenge.provider === 'apple' ? await revokeAppleSession(session) : 'revoked'
  if (revocation === 'retry' || !await eraseVerifiedPatient(challenge.user_id)) return finish('retry')
  return finish(revocation === 'manual' ? 'apple-manual' : 'deleted')
}
