import { describe, expect, it } from 'vitest'
import { conciergeDeadline } from '@/lib/concierge/sla'
import { maskedConciergePhone } from '@/lib/concierge/copy'

const schedule = Array.from({ length: 7 }, (_, index) => ({
  iso_weekday: index + 1, is_open: index < 6, opens_at: '08:00:00', closes_at: '18:00:00', next_day_callback_by: '10:00:00',
}))

describe('concierge callback SLA', () => {
  it('uses Lagos time during the service day and makes a one-hour promise', () => {
    expect(conciergeDeadline(new Date('2026-12-07T16:59:00Z'), schedule)).toEqual({
      dueAt: new Date('2026-12-07T17:59:00Z'), withinHours: true,
    })
  })

  it('starts the next-service-day window at exactly closing time', () => {
    expect(conciergeDeadline(new Date('2026-12-07T17:00:00Z'), schedule)).toEqual({
      dueAt: new Date('2026-12-08T09:00:00Z'), withinHours: false,
    })
  })

  it('skips Sunday and honours a changed service day', () => {
    expect(conciergeDeadline(new Date('2026-12-05T17:00:00Z'), schedule).dueAt.toISOString()).toBe('2026-12-07T09:00:00.000Z')
    const changed = schedule.map(day => ({ ...day, is_open: day.iso_weekday === 2 }))
    expect(conciergeDeadline(new Date('2026-12-05T17:00:00Z'), changed).dueAt.toISOString()).toBe('2026-12-08T09:00:00.000Z')
  })

  it('uses the upcoming service window for a pre-opening query', () => {
    expect(conciergeDeadline(new Date('2026-12-07T06:30:00Z'), schedule).dueAt.toISOString()).toBe('2026-12-07T09:00:00.000Z')
  })

  it('masks the middle of the phone used in callback copy', () => {
    expect(maskedConciergePhone('+2347000004521')).toBe('0700 *** 4521')
  })
})
