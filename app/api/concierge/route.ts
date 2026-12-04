import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { GET as findDrugs } from '@/app/api/drugs/search/route'
import { normalizeNigerianPhone } from '@/lib/notifications/phone'
import { conciergeCopy as copy, maskedConciergePhone } from '@/lib/concierge/copy'
import { conciergeDeadline } from '@/lib/concierge/sla'
import { sendGuestCode, verifyGuestCode } from '@/lib/concierge/termii'
import { offerConciergeAlerts } from '@/lib/concierge/alerts'
import { getConciergeDb, checkConciergeLimit, clientToken, codeLifetime, conciergeJson, containsContactDetails, digest, goodSource, isReturningPhoneSignInEnabled } from '@/lib/concierge/service'
import { handlePhoneSignIn } from '@/lib/concierge/phone-sign-in'

export const dynamic = 'force-dynamic'

const search = z.object({
  query: z.string().trim().min(1).max(160).regex(/^[\p{L}\p{N} .+/-]+$/u).refine(value => !containsContactDetails(value)),
  area: z.string().trim().max(160).refine(value => !containsContactDetails(value)).optional(),
  source: z.string().max(64).optional(),
})
const contact = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(1).max(32),
  email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
  prescription: z.enum(['yes', 'no', 'not_sure']),
  consent: z.literal(true),
})
const payload = z.discriminatedUnion('action', [
  search.extend({ action: z.literal('search') }),
  contact.extend({ action: z.literal('send') }),
  search.merge(contact).extend({
    action: z.literal('submit'),
    challengeId: z.string().uuid(),
    code: z.string().regex(/^\d{6}$/).optional(),
    replaces: z.string().uuid().optional(),
  }),
  z.object({ action: z.literal('return-send'), phone: z.string().max(32) }),
  z.object({ action: z.literal('return-verify'), phone: z.string().max(32), challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }),
])

async function lookup(request: NextRequest, input: z.infer<typeof search>) {
  const url = new URL('/api/drugs/search', request.url)
  url.searchParams.set('q', input.query)
  if (input.area) url.searchParams.set('location', input.area)
  url.searchParams.set('in_stock_only', 'true')
  const response = await findDrugs(new NextRequest(url, { headers: request.headers }))
  if (!response.ok) return null
  const body = await response.json()
  const results: Array<{
    id: string; price: number | null;
    pharmacies?: { pharmacy_name?: string; address?: string };
    products?: { brand_name?: string; generic_name?: string; strength?: string };
  }> = Array.isArray(body.results) ? body.results : []
  const pharmacies = results.map(item => ({
    id: item.id, price: item.price, pharmacy: item.pharmacies?.pharmacy_name,
    address: item.pharmacies?.address, medicine: item.products?.brand_name || item.products?.generic_name,
    strength: item.products?.strength,
  }))
  return { pharmacies, safety: !!body.safety_redirect }
}

export async function POST(request: NextRequest) {
  const db = getConciergeDb()
  if (!db) return conciergeJson({ error: copy.unavailable }, 503)
  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) return conciergeJson({ error: copy.unavailable }, 403)
  const raw = await request.json().catch(() => null)
  const input = payload.safeParse(raw)
  if (!input.success) {
    const needsConsent = raw?.action === 'send' || raw?.action === 'submit'
    return conciergeJson({ error: needsConsent && raw?.consent !== true ? copy.consentRequired
      : raw?.action === 'search' ? copy.invalidSearch : copy.invalidContact }, 400)
  }
  const data = input.data
  if ((data.action === 'return-send' || data.action === 'return-verify') && !isReturningPhoneSignInEnabled()) {
    return conciergeJson({ error: copy.unavailable }, 404)
  }
  const token = clientToken(request)
  const browserDigest = digest('browser', token)
  if (data.action === 'search') {
    const limited = await checkConciergeLimit(db, request, 'search')
    if (limited) return limited
    const results = await lookup(request, data)
    return results ? conciergeJson({ safety: results.safety }, 200, token) : conciergeJson({ error: copy.unavailable }, 503)
  }

  let phone: string
  try { phone = normalizeNigerianPhone(data.phone) }
  catch { return conciergeJson({ error: copy.invalidPhone }, 400) }
  const phoneDigest = digest('phone', phone)
  try {
    if (data.action === 'return-send' || data.action === 'return-verify') {
      return await handlePhoneSignIn(db, request, data, phone, phoneDigest, browserDigest, token)
    }
    if (data.action === 'send') {
      const limited = await checkConciergeLimit(db, request, 'code_send', phone)
      if (limited) return limited
      const challengeId = randomUUID()
      let providerReference: string | null = null
      try { providerReference = await sendGuestCode(phone) }
      catch { /* An SMS outage may permit intake but never user sign-in. */ }
      const now = new Date()
      const { error } = await db.from('concierge_otp_challenges').insert({
        id: challengeId, phone_digest: phoneDigest, browser_digest: browserDigest, purpose: 'guest_verify',
        provider_reference: providerReference, provider_failed_at: providerReference ? null : now.toISOString(),
        expires_at: new Date(now.getTime() + codeLifetime).toISOString(),
      })
      if (error) throw new Error('Could not save concierge challenge')
      return conciergeJson({ challengeId, smsUnavailable: !providerReference }, 200, token)
    }

    const { data: challenge, error: challengeError } = await db.from('concierge_otp_challenges').select('*')
      .eq('id', data.challengeId).eq('phone_digest', phoneDigest).eq('browser_digest', browserDigest)
      .eq('purpose', 'guest_verify').gt('expires_at', new Date().toISOString()).maybeSingle()
    if (challengeError) throw new Error('Could not read concierge challenge')
    if (!challenge) return conciergeJson({ error: copy.invalidCode }, 400)
    if (!challenge.verified_at && !challenge.provider_failed_at) {
      const limited = await checkConciergeLimit(db, request, 'code_verify', phone)
      if (limited) return limited
      if (!data.code || !challenge.provider_reference || !await verifyGuestCode(challenge.provider_reference, data.code)) {
        return conciergeJson({ error: copy.invalidCode }, 400)
      }
      const { error } = await db.from('concierge_otp_challenges').update({ verified_at: new Date().toISOString() })
        .eq('id', challenge.id)
      if (error) throw new Error('Could not confirm concierge challenge')
      challenge.verified_at = true
    }

    const verified = !!challenge.verified_at
    const limited = await checkConciergeLimit(db, request, 'search', phone)
    if (limited) return limited
    const result = await lookup(request, data)
    if (!result) return conciergeJson({ error: copy.unavailable }, 503)
    if (result.safety) return conciergeJson({ safety: true })
    const now = new Date()
    const source = goodSource(data.source)
    const { data: savedRequest, error: savedError } = await db.from('search_requests')
      .select('id,concierge_status,sla_due_at,created_at,result_count')
      .eq('id', challenge.id).maybeSingle()
    if (savedError) throw new Error('Could not inspect concierge request')
    if (savedRequest && savedRequest.result_count !== result.pharmacies.length) {
      return conciergeJson({ error: copy.unavailable }, 409)
    }
    let saved = savedRequest
    if (!saved) {
      const contactValues = {
        phone_e164: phone, full_name: data.name, email: data.email || null, area: data.area || null,
        source, consent_given_at: now.toISOString(), consent_text_version: copy.consentVersion,
      }
      const { error: createError } = await db.from('guest_contacts').upsert({ ...contactValues, phone_verified: verified },
        { onConflict: 'phone_e164', ignoreDuplicates: !verified })
      if (createError) throw new Error('Could not save concierge contact')
      const { data: guest, error: guestError } = await db.from('guest_contacts').select('id')
        .eq('phone_e164', phone).single()
      if (guestError || !guest) throw new Error('Could not load concierge contact')
      const [hours, catalogue] = await Promise.all([
        result.pharmacies.length ? Promise.resolve({ data: null, error: null })
          : db.from('concierge_service_hours').select('iso_weekday,is_open,opens_at,closes_at,next_day_callback_by'),
        db.rpc('match_catalogue_product', { search_query: data.query }),
      ])
      if (hours.error) throw new Error('Could not calculate concierge deadline')
      const due = hours.data ? conciergeDeadline(now, hours.data) : null
      const best = Array.isArray(catalogue.data) ? catalogue.data[0] : null
      const match = best && typeof best.id === 'string' && Number(best.confidence) >= 0.6
        ? await db.from('products').select('generic_name').eq('id', best.id).maybeSingle() : null
      const { error: insertError } = await db.from('search_requests').upsert({
        id: challenge.id, query_text: data.query, normalized_drug: match?.data?.generic_name || null,
        result_count: result.pharmacies.length, has_prescription: data.prescription,
        guest_contact_id: guest.id, guest_phone_verified: verified,
        unverified_full_name: verified ? null : data.name, unverified_email: verified ? null : data.email || null,
        guest_claim_digest: verified ? null : browserDigest,
        location: data.area || null, source, consent_given_at: now.toISOString(),
        consent_text_version: copy.consentVersion, sla_due_at: due?.dueAt.toISOString() || null,
      }, { onConflict: 'id', ignoreDuplicates: true })
      if (insertError) throw new Error('Could not save concierge search')
      const { data: inserted, error: insertedError } = await db.from('search_requests')
        .select('id,concierge_status,sla_due_at,created_at,result_count').eq('id', challenge.id).single()
      if (insertedError || !inserted) throw new Error('Could not load concierge search receipt')
      saved = inserted
    }
    if (data.replaces && data.replaces !== saved.id) {
      const { data: oldChallenge } = await db.from('concierge_otp_challenges').select('id')
        .eq('id', data.replaces).eq('browser_digest', browserDigest).eq('purpose', 'guest_verify').maybeSingle()
      if (oldChallenge) {
        await db.from('search_requests').update({ concierge_status: 'cancelled', closed_at: now.toISOString() })
          .eq('id', oldChallenge.id).in('concierge_status', ['new', 'calling'])
      }
    }
    await db.from('concierge_otp_challenges').update({ consumed_at: now.toISOString() }).eq('id', challenge.id)
    if (!saved.result_count) {
      // Delivery is retried from the durable job if an immediate attempt fails.
      await offerConciergeAlerts(db, saved.id).catch(() => undefined)
    }
    const withinHours = saved.sla_due_at && Date.parse(saved.sla_due_at) - Date.parse(saved.created_at) <= 3_601_000
    return conciergeJson({
      id: saved.id, pharmacies: result.pharmacies, phoneMasked: maskedConciergePhone(phone),
      callback: saved.result_count ? null : withinHours ? copy.withinHour : copy.nextServiceDay,
    })
  } catch {
    return conciergeJson({ error: copy.unavailable }, 503)
  }
}
