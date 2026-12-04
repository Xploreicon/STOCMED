import 'server-only'
import { createHmac, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdminClient } from '@/lib/supabase/admin'
import { conciergeCopy as copy } from './copy'

export const conciergeCookie = 'stocmed_concierge'
export const codeLifetime = 5 * 60_000

export function isReturningPhoneSignInEnabled() {
  return process.env.CONCIERGE_RETURNING_PHONE_ENABLED === 'true'
}

export function getConciergeDb(): SupabaseClient | null {
  return process.env.CONCIERGE_ENABLED === 'true' && process.env.CONCIERGE_HMAC_SECRET
    ? getAdminClient()
    : null
}

export function digest(namespace: string, value: string) {
  const secret = process.env.CONCIERGE_HMAC_SECRET
  if (!secret) throw new Error('Concierge secret unavailable')
  return createHmac('sha256', secret).update(namespace + ':' + value).digest('hex')
}

export function clientToken(request: NextRequest) {
  const existing = request.cookies.get(conciergeCookie)?.value
  return existing && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : randomBytes(32).toString('base64url')
}

export function conciergeJson(body: unknown, status = 200, token?: string) {
  const response = NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
  if (token) {
    response.cookies.set(conciergeCookie, token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
      path: '/', maxAge: 60 * 60 * 24 * 30,
    })
  }
  return response
}

const limits = {
  search: { ip: 30, phone: 8, seconds: 300 },
  code_send: { ip: 12, phone: 3, seconds: 600 },
  code_verify: { ip: 30, phone: 6, seconds: 600 },
} as const

export async function checkConciergeLimit(
  db: SupabaseClient,
  request: NextRequest,
  operation: keyof typeof limits,
  phone?: string,
) {
  const limit = limits[operation]
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim() || 'unknown'
  const subjects: Array<{ key: string; value: string; cap: number }> = [{ key: 'ip', value: ip, cap: limit.ip }]
  if (phone) subjects.push({ key: 'phone', value: phone, cap: limit.phone })

  for (const subject of subjects) {
    const scope = operation + '_' + subject.key
    const { data, error } = await db.rpc('concierge_count_attempt', {
      p_scope: scope, p_subject_digest: digest(subject.key, subject.value), p_window_seconds: limit.seconds,
    }).single()
    if (error || !data) return conciergeJson({ error: copy.unavailable }, 503)
    const counter = data as { attempt_count: number; expires_at: string }
    if (counter.attempt_count > subject.cap) {
      const response = conciergeJson({ error: copy.limited }, 429)
      response.headers.set('Retry-After', String(Math.max(1, Math.ceil((Date.parse(counter.expires_at) - Date.now()) / 1000))))
      return response
    }
  }
  return null
}

export function containsContactDetails(value: string) {
  return /@|(?:\d[\s()+.-]*){7,}/.test(value)
}

export function goodSource(value: unknown) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) ? value : 'web'
}
