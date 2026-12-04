import 'server-only'
import { randomUUID } from 'node:crypto'
import { createClient as createAuthClient, type SupabaseClient } from '@supabase/supabase-js'
import type { NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { conciergeCopy as copy } from './copy'
import { checkConciergeLimit, codeLifetime, conciergeJson } from './service'

type PhoneAction =
  | { action: 'return-send' }
  | { action: 'return-verify'; challengeId: string; code: string }

export async function handlePhoneSignIn(
  db: SupabaseClient,
  request: NextRequest,
  action: PhoneAction,
  phone: string,
  phoneDigest: string,
  browserDigest: string,
  token: string,
) {
  const limit = await checkConciergeLimit(db, request, action.action === 'return-send' ? 'code_send' : 'code_verify', phone)
  if (limit) return limit
  const auth = createAuthClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  }).auth
  const { data: guest, error: guestError } = await db.from('guest_contacts')
    .select('id,user_id,full_name,area').eq('phone_e164', phone).maybeSingle()
  if (guestError) throw new Error('Could not read returning concierge contact')

  if (action.action === 'return-send') {
    if (!guest) return conciergeJson({ challengeId: randomUUID() }, 200, token)
    if (!guest.user_id) {
      const { error } = await db.auth.admin.createUser({
        phone, phone_confirm: false, app_metadata: { stocmed_concierge_phone: true },
      })
      if (error && error.code !== 'phone_exists' && error.code !== 'user_already_exists') {
        return conciergeJson({ error: copy.unavailable }, 503)
      }
    }
    const { error } = await auth.signInWithOtp({ phone, options: { shouldCreateUser: false } })
    if (error) return conciergeJson({ error: copy.unavailable }, 503)
    const challengeId = randomUUID()
    const { error: saveError } = await db.from('concierge_otp_challenges').insert({
      id: challengeId, phone_digest: phoneDigest, browser_digest: browserDigest,
      purpose: 'patient_sign_in', expires_at: new Date(Date.now() + codeLifetime).toISOString(),
    })
    if (saveError) throw new Error('Could not save phone sign-in challenge')
    return conciergeJson({ challengeId }, 200, token)
  }

  if (!guest) return conciergeJson({ error: copy.invalidCode }, 400)
  const { data: challenge, error: challengeError } = await db.from('concierge_otp_challenges').select('id')
    .eq('id', action.challengeId).eq('purpose', 'patient_sign_in').eq('phone_digest', phoneDigest)
    .eq('browser_digest', browserDigest).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (challengeError) throw new Error('Could not read phone sign-in challenge')
  if (!challenge) return conciergeJson({ error: copy.invalidCode }, 400)

  const { data, error } = await auth.verifyOtp({ type: 'sms', phone, token: action.code })
  const { session, user } = data
  if (error || !session || !user || !user.phone_confirmed_at || (guest.user_id && guest.user_id !== user.id)) {
    return conciergeJson({ error: copy.invalidCode }, 400)
  }
  const { data: profile, error: profileError } = await db.from('users').select('role,is_admin,is_stocmed_sp,is_licensed_pharmacist')
    .eq('user_id', user.id).maybeSingle()
  if (profileError) throw new Error('Could not verify returning patient role')
  if (profile && (profile.role !== 'patient' || profile.is_admin || profile.is_stocmed_sp || profile.is_licensed_pharmacist)) {
    return conciergeJson({ error: copy.invalidCode }, 403)
  }
  if (!profile) {
    if (user.app_metadata.stocmed_concierge_phone !== true) return conciergeJson({ error: copy.invalidCode }, 403)
    const { error: createError } = await db.from('users').insert({
      user_id: user.id, role: 'patient', full_name: guest.full_name, phone, location: guest.area,
    })
    if (createError) throw new Error('Could not provision a phone patient')
  }

  const now = new Date().toISOString()
  const { data: used, error: useError } = await db.from('concierge_otp_challenges')
    .update({ verified_at: now, consumed_at: now }).eq('id', challenge.id).is('consumed_at', null).select('id').maybeSingle()
  if (useError || !used) return conciergeJson({ error: copy.invalidCode }, 400)
  const { data: owner, error: linkError } = await db.from('guest_contacts').update({ user_id: user.id, phone_verified: true })
    .eq('id', guest.id).or('user_id.is.null,user_id.eq.' + user.id).select('id').maybeSingle()
  if (linkError || !owner) throw new Error('Could not link returning patient')
  const { error: claimError } = await db.from('search_requests').update({
    guest_phone_verified: true, unverified_full_name: null, unverified_email: null, guest_claim_digest: null,
  }).eq('guest_contact_id', guest.id).eq('guest_phone_verified', false).eq('guest_claim_digest', browserDigest)
  if (claimError) throw new Error('Could not link guest searches on this device')
  let activeSession = session
  if (user.user_metadata.role !== 'patient') {
    // Middleware expects the navigation hint. The persisted role above is the authority.
    const { error: metadataError } = await auth.updateUser({ data: { role: 'patient' } })
    if (metadataError) throw new Error('Could not prepare patient navigation')
    const refreshed = await auth.refreshSession()
    if (refreshed.error || !refreshed.data.session) throw new Error('Could not refresh phone session')
    activeSession = refreshed.data.session
  }
  const cookieAuth = await createClient()
  const { error: sessionError } = await cookieAuth.auth.setSession({
    access_token: activeSession.access_token, refresh_token: activeSession.refresh_token,
  })
  if (sessionError) throw new Error('Could not activate phone session')
  return conciergeJson({ signedIn: true }, 200, token)
}
