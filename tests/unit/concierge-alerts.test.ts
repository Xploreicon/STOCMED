import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/notifications/core', () => ({
  createOutboxDelivery: vi.fn(),
  underGlobalChannelCap: vi.fn(),
  finishDelivery: vi.fn(),
}))
vi.mock('@/lib/notifications/email', () => ({ deliverQueuedEmail: vi.fn() }))

import { offerConciergeAlerts } from '@/lib/concierge/alerts'
import { checkConciergeLimit } from '@/lib/concierge/service'
import { createOutboxDelivery, underGlobalChannelCap } from '@/lib/notifications/core'
import { deliverQueuedEmail } from '@/lib/notifications/email'

const id = '33333333-1111-4111-8111-111111111111'

function fakeAlertDb(kind: string, status: string, sensitiveText = false) {
  const row = {
    search_request_id: id, queue_version: 1, kind,
    search_requests: {
      normalized_drug: sensitiveText ? 'Fixture 07000000001' : 'Fixture Medicine',
      location: sensitiveText ? 'fixture@example.invalid' : 'Yaba',
      has_prescription: 'not_sure', concierge_status: status, queue_version: 1, sla_due_at: '2026-12-07T10:00:00Z',
    },
  }
  const select = {
    is: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    then: (resolve: (data: unknown) => void) => resolve({ data: [row] }),
  }
  const update = { eq: vi.fn().mockReturnThis(), then: (resolve: (data: unknown) => void) => resolve({ error: null }) }
  return { from: () => ({ select: () => select, update: () => update }) } as unknown as SupabaseClient
}

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

describe('concierge alert transport', () => {
  it('offers an initial email once per queue entry and redacts contact-shaped fields', async () => {
    vi.stubEnv('CONCIERGE_ALERT_EMAIL', 'concierge@example.invalid')
    vi.stubEnv('CONCIERGE_APP_URL', 'https://preview.example.invalid')
    const db = fakeAlertDb('initial', 'new', true)
    vi.mocked(underGlobalChannelCap).mockResolvedValue(true)
    vi.mocked(createOutboxDelivery)
      .mockResolvedValueOnce({ delivery: { id, status: 'queued' }, duplicate: false })
      .mockResolvedValueOnce({ delivery: { id, status: 'sent' }, duplicate: true })
    await offerConciergeAlerts(db, id)
    await offerConciergeAlerts(db, id)
    expect(deliverQueuedEmail).toHaveBeenCalledTimes(1)
    const record = vi.mocked(createOutboxDelivery).mock.calls[0][0]
    expect(record).toMatchObject({
      recipient: 'concierge@example.invalid', idempotencyKey: 'concierge:' + id + ':1:initial',
    })
    expect(record.payload.text).toContain('/admin/searches?record=' + id)
    expect(JSON.stringify(record.payload)).not.toMatch(/07000000001|fixture@example\.invalid/)
  })

  it('suppresses the reminder after the search leaves New', async () => {
    vi.stubEnv('CONCIERGE_ALERT_EMAIL', 'concierge@example.invalid')
    vi.stubEnv('CONCIERGE_APP_URL', 'https://preview.example.invalid')
    expect(await offerConciergeAlerts(fakeAlertDb('sla_reminder', 'calling'))).toBe(0)
    expect(createOutboxDelivery).not.toHaveBeenCalled()
  })

  it.each([['search', 9], ['code_send', 4], ['code_verify', 7]] as const)(
    'blocks repeated %s for a phone despite a fresh IP bucket', async (scope, phoneCount) => {
      vi.stubEnv('CONCIERGE_HMAC_SECRET', 'fixture-hmac-secret')
      const rpc = vi.fn((_name, values) => ({ single: async () => ({
        data: { attempt_count: values.p_scope.endsWith('_phone') ? phoneCount : 1, expires_at: new Date(Date.now() + 60_000).toISOString() },
      }) }))
      const db = { rpc } as unknown as SupabaseClient
      const request = new NextRequest('https://preview.example.invalid/api/concierge', {
        headers: { 'x-vercel-forwarded-for': '203.0.113.9' },
      })
      const limited = await checkConciergeLimit(db, request, scope, '+2347000000001')
      expect(limited?.status).toBe(429)
      expect(rpc.mock.calls.map(([, params]) => params.p_scope)).toEqual([scope + '_ip', scope + '_phone'])
      expect(JSON.stringify(rpc.mock.calls)).not.toMatch(/203\.0\.113\.9|2347000000001/)
    },
  )
})
