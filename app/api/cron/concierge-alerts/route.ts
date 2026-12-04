import { NextRequest } from 'next/server'
import { getConciergeDb, conciergeJson } from '@/lib/concierge/service'
import { offerConciergeAlerts } from '@/lib/concierge/alerts'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== 'Bearer ' + secret) {
    return conciergeJson({ error: 'Unauthorized' }, 401)
  }
  const db = getConciergeDb()
  if (!db) return conciergeJson({ offered: 0 })
  try {
    const now = new Date().toISOString()
    const takenBefore = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const [offered, counters, challenges] = await Promise.all([
      offerConciergeAlerts(db),
      db.from('concierge_rate_windows').delete().lte('expires_at', now),
      db.from('concierge_otp_challenges').delete().or('and(consumed_at.is.null,expires_at.lte.' + now + '),consumed_at.lte.' + takenBefore),
    ])
    if (counters.error || challenges.error) return conciergeJson({ error: 'Could not clear expired challenges' }, 503)
    return conciergeJson({ offered })
  } catch {
    return conciergeJson({ error: 'Could not offer concierge alerts' }, 503)
  }
}
