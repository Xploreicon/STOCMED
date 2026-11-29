import { NextRequest, NextResponse } from 'next/server'
import { deletionProvider, eraseVerifiedPatient, startDeletionOAuth, verifyDeletionPassword } from '@/lib/auth/account-deletion'
import { hasBearerAuthorization } from '@/lib/native-transport'
import { createRequestClient, nativeOptions, withNativeTransport } from '@/lib/supabase/request'

function respond(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(request: NextRequest) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return respond({ error: 'Confirmation is required' }, 415)
  }

  let input: { confirm?: unknown; password?: unknown }
  try {
    input = await request.json()
  } catch {
    return respond({ error: 'Confirmation is required' }, 400)
  }
  if (input?.confirm !== true) return respond({ error: 'Confirmation is required' }, 400)

  const supabase = await createRequestClient(request)
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return respond({ error: 'Sign in before deleting your account' }, 401)

  const { data: profile, error: profileError } = await (supabase as any).from('users')
    .select('role,is_admin,is_stocmed_sp,is_licensed_pharmacist').eq('user_id', user.id).maybeSingle()
  if (profileError) return respond({ error: 'Your account could not be checked' }, 503)
  if (profile && (profile.role !== 'patient' || profile.is_admin || profile.is_stocmed_sp || profile.is_licensed_pharmacist)) {
    return respond({ error: 'Contact support to delete this account' }, 403)
  }

  const provider = deletionProvider(user)
  if (provider !== 'password') {
    const challenge = await startDeletionOAuth(user.id, provider, hasBearerAuthorization(request), request.nextUrl)
    return challenge ? respond(challenge) : respond({ error: 'Account reauthentication is temporarily unavailable' }, 503)
  }

  if (typeof input.password !== 'string' || !await verifyDeletionPassword(user, input.password)) {
    return respond({ error: 'Enter the current password for this account' }, 401)
  }
  if (!await eraseVerifiedPatient(user.id)) {
    return respond({ error: 'Your account could not be deleted. Retry or contact support.' }, 503)
  }
  return respond({ deleted: true })
}

export const POST = withNativeTransport(handlePOST)
export const OPTIONS = nativeOptions
