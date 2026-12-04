import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  handlePhoneSignIn: vi.fn(),
  sendGuestCode: vi.fn(),
  insert: vi.fn(),
  countAttempt: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/app/api/drugs/search/route', () => ({ GET: vi.fn() }))
vi.mock('@/lib/concierge/alerts', () => ({ offerConciergeAlerts: vi.fn() }))
vi.mock('@/lib/concierge/phone-sign-in', () => ({ handlePhoneSignIn: mocks.handlePhoneSignIn }))
vi.mock('@/lib/concierge/termii', () => ({
  sendGuestCode: mocks.sendGuestCode,
  sendAuthCode: vi.fn(),
  verifyGuestCode: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({
  getAdminClient: () => ({
    from: () => ({ insert: mocks.insert }),
    rpc: () => ({ single: mocks.countAttempt }),
  }),
}))

import { POST as concierge } from '@/app/api/concierge/route'
import { POST as smsHook } from '@/app/api/concierge/auth-sms/route'

const phone = '07000000001'
const challengeId = 'de4b6bf7-71cf-4426-96b9-8b38d517e2b8'

function request(body: unknown, path = '/api/concierge') {
  return new NextRequest('https://preview.example.invalid' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('concierge returning phone sign-in release gate', () => {
  beforeEach(() => {
    vi.stubEnv('CONCIERGE_ENABLED', 'true')
    vi.stubEnv('CONCIERGE_HMAC_SECRET', 'fixture-hmac-secret')
    vi.stubEnv('CONCIERGE_RETURNING_PHONE_ENABLED', undefined)
    vi.stubEnv('CONCIERGE_AUTH_SMS_HOOK_SECRET', 'fixture-hook-secret')
  })

  afterEach(() => {
    vi.resetAllMocks()
    vi.unstubAllEnvs()
  })

  it('refuses both returning actions by default before counting or provisioning', async () => {
    const send = await concierge(request({ action: 'return-send', phone }))
    const verify = await concierge(request({ action: 'return-verify', phone, challengeId, code: '123456' }))
    expect([send.status, verify.status]).toEqual([404, 404])
    expect(mocks.handlePhoneSignIn).not.toHaveBeenCalled()
    expect(mocks.countAttempt).not.toHaveBeenCalled()
  })

  it('leaves guest OTP enabled when returning sign-in is disabled', async () => {
    mocks.countAttempt.mockResolvedValue({ data: { attempt_count: 1 }, error: null })
    mocks.sendGuestCode.mockResolvedValue('fixture-provider-reference')
    mocks.insert.mockResolvedValue({ error: null })
    const result = await concierge(request({
      action: 'send', phone, name: 'Synthetic Patient', prescription: 'no', consent: true,
    }))
    expect(result.status).toBe(200)
    expect((await result.json()).smsUnavailable).toBe(false)
    expect(mocks.sendGuestCode).toHaveBeenCalledWith('+2347000000001')
  })

  it('leaves the returning SMS hook unavailable despite a configured hook secret', async () => {
    expect((await smsHook(request({}, '/api/concierge/auth-sms'))).status).toBe(503)
  })

  it('allows an opted-in preview to reach the returning sign-in handler', async () => {
    vi.stubEnv('CONCIERGE_RETURNING_PHONE_ENABLED', 'true')
    mocks.handlePhoneSignIn.mockResolvedValue(NextResponse.json({ challengeId }))
    const result = await concierge(request({ action: 'return-send', phone }))
    expect(result.status).toBe(200)
    expect(mocks.handlePhoneSignIn).toHaveBeenCalledOnce()
  })
})
