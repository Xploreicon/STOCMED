import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createOutboxDelivery, underGlobalChannelCap, finishDelivery } from '@/lib/notifications/core'
import { deliverQueuedEmail } from '@/lib/notifications/email'
import { conciergeCopy } from './copy'
import { containsContactDetails } from './service'

const subject = 'StocMed concierge follow-up'

function safeLabel(value: unknown, fallback: string) {
  if (typeof value !== 'string' || containsContactDetails(value)) return fallback
  return value.replace(/[\r\n]/g, ' ').slice(0, 160)
}

export async function offerConciergeAlerts(db: SupabaseClient, searchId?: string) {
  const recipient = process.env.CONCIERGE_ALERT_EMAIL
  const site = process.env.CONCIERGE_APP_URL
  if (!recipient || !site) return 0
  let query = db.from('concierge_alert_jobs')
    .select('search_request_id,queue_version,kind,search_requests(normalized_drug,location,has_prescription,sla_due_at,concierge_status,queue_version)')
    .is('offered_at', null).lte('due_at', new Date().toISOString()).order('due_at').limit(20)
  if (searchId) query = query.eq('search_request_id', searchId).eq('kind', 'initial')
  const { data, error } = await query
  if (error) throw new Error('Could not read concierge alert jobs')
  let offered = 0
  for (const job of data || []) {
    const search = Array.isArray(job.search_requests) ? job.search_requests[0] : job.search_requests
    const active = search && search.queue_version === job.queue_version
    if (active && (job.kind === 'initial' || search.concierge_status === 'new')) {
      const drug = safeLabel(search.normalized_drug, 'Medicine search')
      const area = safeLabel(search.location, 'Area not supplied')
      const answer = conciergeCopy.answers[search.has_prescription as keyof typeof conciergeCopy.answers]
      const deadline = new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos',
      }).format(new Date(search.sla_due_at))
      const link = new URL('/admin/searches?record=' + job.search_request_id, site).toString()
      const text = [job.kind === 'initial' ? 'New search needs a callback.' : 'Callback deadline approaching.',
        'Drug: ' + drug, 'Area: ' + area, 'Prescription: ' + answer, 'Due: ' + deadline + ' (Lagos)', link].join('\n')
      const html = '<pre>' + text.replace(/[&<>]/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[value] || value)) + '</pre>'
      const { delivery, duplicate } = await createOutboxDelivery({
        channel: 'email', provider: 'resend', type: 'concierge_followup', recipient,
        idempotencyKey: ['concierge', job.search_request_id, job.queue_version, job.kind].join(':'),
        payload: { subject, text, html },
      })
      if (!duplicate) {
        if (await underGlobalChannelCap('email')) await deliverQueuedEmail(delivery)
        else await finishDelivery(delivery.id, { status: 'skipped', error: 'Daily email safety cap reached' })
      }
      offered++
    }
    const { error: markError } = await db.from('concierge_alert_jobs').update({ offered_at: new Date().toISOString() })
      .eq('search_request_id', job.search_request_id).eq('queue_version', job.queue_version).eq('kind', job.kind)
    if (markError) throw new Error('Could not mark concierge alert job')
  }
  return offered
}
