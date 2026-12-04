import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { normalizeNigerianPhone } from '@/lib/notifications/phone'
import { conciergeJson, getConciergeDb, isReturningPhoneSignInEnabled } from '@/lib/concierge/service'
import { sendAuthCode } from '@/lib/concierge/termii'

// Supabase passes Standard Webhooks headers on its signed Send SMS hook.
function verifyHook(request: NextRequest, body: string, secret: string) {
  const id = request.headers.get('webhook-id')
  const time = request.headers.get('webhook-timestamp')
  const signatures = request.headers.get('webhook-signature')
  if (!id || !time || !signatures || !/^\d{10}$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false
  const key = Buffer.from(secret.replace(/^v1,/, '').replace(/^whsec_/, ''), 'base64')
  if (key.length < 16) return false
  const expected = createHmac('sha256', key).update(id + '.' + time + '.' + body).digest()
  return signatures.split(' ').some(signature => {
    const [version, value] = signature.split(',')
    if (version !== 'v1' || !value) return false
    const actual = Buffer.from(value, 'base64')
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  })
}

export async function POST(request: NextRequest) {
  const secret = process.env.CONCIERGE_AUTH_SMS_HOOK_SECRET
  if (!isReturningPhoneSignInEnabled() || !secret || !getConciergeDb()) return conciergeJson({ error: 'Unavailable' }, 503)
  const body = await request.text()
  if (body.length > 32768 || !verifyHook(request, body, secret)) return conciergeJson({ error: 'Unauthorized' }, 401)
  try {
    const { user, sms } = z.object({
      user: z.object({ phone: z.string().max(32) }),
      sms: z.object({ otp: z.string().regex(/^\d{6}$/) }),
    }).parse(JSON.parse(body))
    await sendAuthCode(normalizeNigerianPhone(user.phone), sms.otp)
    return conciergeJson({})
  } catch {
    return conciergeJson({ error: 'SMS could not be sent' }, 503)
  }
}
