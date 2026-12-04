import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthorizedAdmin } from '@/lib/admin/authorization'
import { conciergeDeadline } from '@/lib/concierge/sla'
import { conciergeJson, containsContactDetails, getConciergeDb } from '@/lib/concierge/service'
import { offerConciergeAlerts } from '@/lib/concierge/alerts'

export const dynamic = 'force-dynamic'
const statuses = ['not_needed', 'new', 'calling', 'matched', 'fulfilled', 'no_stock_found', 'unreachable', 'cancelled'] as const
const columns = [
  'id', 'query_text', 'normalized_drug', 'result_count', 'location', 'source', 'has_prescription',
  'concierge_status', 'sla_due_at', 'created_at', 'first_contacted_at', 'closed_at', 'guest_phone_verified',
  'unverified_full_name', 'unverified_email', 'matched_pharmacy_name', 'matched_pharmacy_phone',
  'matched_pharmacy_id', 'price_quoted', 'outcome_notes', 'assigned_admin_id',
  'guest_contacts(id,full_name,phone_e164,email,area,phone_verified,user_id)',
  'users!search_requests_user_id_fkey(user_id,full_name,phone,email,location)',
].join(',')
const text = z.string().trim().max(4000)
const searchDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(value + 'T00:00:00+01:00')))
const listInput = z.object({
  action: z.literal('list'),
  tab: z.enum(['all', 'queue', 'people']),
  status: z.enum(statuses).optional(), zero: z.boolean().optional(),
  from: searchDate.optional(), to: searchDate.optional(),
  source: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).optional(),
  drug: z.string().trim().max(160).refine(value => !containsContactDetails(value)).optional(),
  page: z.number().int().min(0).max(10000).default(0), csv: z.boolean().optional(),
})
const body = z.discriminatedUnion('action', [
  listInput,
  z.object({ action: z.literal('detail'), id: z.string().uuid() }),
  z.object({
    action: z.literal('update'), id: z.string().uuid(), status: z.enum(statuses),
    pharmacyName: z.string().trim().max(255).optional(),
    pharmacyPhone: z.string().regex(/^\+234[0-9]{7,10}$/).or(z.literal('')).optional(),
    linkedPharmacyId: z.string().uuid().or(z.literal('')).optional(),
    price: z.number().nonnegative().max(9_999_999_999.99).nullable().optional(), notes: text.optional(),
  }),
  z.object({
    action: z.literal('stock-check'), id: z.string().uuid(), pharmacyName: z.string().trim().min(1).max(255),
    pharmacyPhone: z.string().regex(/^\+234[0-9]{7,10}$/), area: z.string().trim().min(1).max(160),
    hasStock: z.boolean(), price: z.number().nonnegative().max(9_999_999_999.99).nullable().optional(),
  }),
  z.object({ action: z.literal('erase'), id: z.string().uuid() }),
  z.object({
    action: z.literal('hours'),
    days: z.array(z.object({ iso_weekday: z.number().int().min(1).max(7), is_open: z.boolean(),
      opens_at: z.string().regex(/^\d{2}:\d{2}$/), closes_at: z.string().regex(/^\d{2}:\d{2}$/) })).length(7)
      .refine(days => new Set(days.map(day => day.iso_weekday)).size === 7),
  }),
])

function csvCell(value: unknown) {
  const clean = value == null ? '' : String(value)
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(clean) ? "'" + clean : clean
  return '"' + safe.replace(/"/g, '""') + '"'
}

function formatSearch(row: any) {
  const contact = row.guest_contacts
  const user = row.users
  return {
    id: row.id, query: row.query_text, drug: row.normalized_drug, count: row.result_count,
    name: row.guest_phone_verified === false ? row.unverified_full_name : contact?.full_name || user?.full_name,
    phone: contact?.phone_e164 || user?.phone, phoneVerified: row.guest_phone_verified,
    email: row.guest_phone_verified === false ? row.unverified_email : contact?.email || user?.email,
    area: row.location || (row.guest_phone_verified === false ? null : contact?.area || user?.location),
    source: row.source, prescription: row.has_prescription, status: row.concierge_status,
    due: row.sla_due_at, time: row.created_at, contacted: row.first_contacted_at, closed: row.closed_at,
    matchedPharmacyName: row.matched_pharmacy_name, matchedPharmacyPhone: row.matched_pharmacy_phone,
    matchedPharmacyId: row.matched_pharmacy_id, price: row.price_quoted, notes: row.outcome_notes,
    contactId: contact?.id, userId: contact?.user_id || user?.user_id, assignedAdminId: row.assigned_admin_id,
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) return conciergeJson({ error: 'Forbidden' }, 403)
  const admin = await getAuthorizedAdmin()
  if ('error' in admin) return conciergeJson({ error: admin.error }, admin.status)
  const db = getConciergeDb()
  if (!db) return conciergeJson({ error: 'Concierge unavailable' }, 503)
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return conciergeJson({ error: 'Check the fields and try again.' }, 400)
  const input = parsed.data
  try {
    if (input.action === 'list') {
      if (input.tab === 'people') {
        const low = input.page * 50
        const [guests, patients] = await Promise.all([
          db.from('guest_contacts').select('id,user_id,full_name,phone_e164,email,area,phone_verified,search_requests(id,query_text,created_at,concierge_status)')
            .order('created_at', { ascending: false }).order('created_at', { referencedTable: 'search_requests', ascending: false })
            .limit(10, { referencedTable: 'search_requests' }).range(low, low + 49),
          db.from('users').select('user_id,full_name,phone,email,location').eq('role', 'patient').order('created_at', { ascending: false }).range(low, low + 49),
        ])
        if (guests.error || patients.error) throw new Error('Could not read people')
        const ids = patients.data.map(patient => patient.user_id)
        const history = ids.length ? await db.from('user_search_history').select('id,user_id,query_text,searched_at')
          .in('user_id', ids).order('searched_at', { ascending: false }).limit(500) : { data: [], error: null }
        if (history.error) throw new Error('Could not read patient search history')
        const accountRows = patients.data.map(patient => ({
          ...patient, search_requests: (history.data || []).filter(item => item.user_id === patient.user_id),
        }))
        return conciergeJson({ people: [...guests.data, ...accountRows] })
      }
      const low = input.page * 50
      let rows = db.from('search_requests').select(columns, { count: 'exact' })
      if (input.tab === 'queue') rows = rows.in('concierge_status', ['new', 'calling']).order('sla_due_at', { ascending: true })
      if (input.status) rows = rows.eq('concierge_status', input.status)
      if (input.zero) rows = rows.eq('result_count', 0)
      if (input.from) rows = rows.gte('created_at', input.from + 'T00:00:00+01:00')
      if (input.to) {
        const end = new Date(Date.parse(input.to + 'T00:00:00+01:00') + 86400000)
        rows = rows.lt('created_at', end.toISOString())
      }
      if (input.source) rows = rows.eq('source', input.source)
      if (input.drug) {
        const pattern = '%' + input.drug.replace(/[\\_%]/g, value => '\\' + value) + '%'
        rows = rows.ilike('query_text', pattern)
      }
      const { data, error, count } = await rows.order('created_at', { ascending: false }).order('id')
        .range(input.csv ? 0 : low, input.csv ? 999 : low + 49)
      if (error) throw new Error('Could not read concierge searches')
      const results = (data || []).map(formatSearch)
      if (input.csv) {
        if ((count || 0) > results.length) return conciergeJson({ error: 'Narrow the filters to export up to 1,000 searches.' }, 400)
        const header = ['Time', 'Drug', 'Results', 'Name', 'Phone', 'Email', 'Area', 'Source', 'Prescription', 'Status', 'SLA due']
        const csv = [header, ...results.map(row => [row.time, row.drug || row.query, row.count, row.name, row.phone, row.email, row.area, row.source, row.prescription, row.status, row.due])]
          .map(line => line.map(csvCell).join(',')).join('\r\n')
        return new NextResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="stocmed-searches.csv"', 'Cache-Control': 'private, no-store' } })
      }
      const today = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date())
      const from = new Date(today + 'T00:00:00+01:00').toISOString()
      const [searches, zero, matched, fulfilled, calls, hours] = await Promise.all([
        db.from('search_requests').select('id', { count: 'exact', head: true }).gte('created_at', from),
        db.from('search_requests').select('id', { count: 'exact', head: true }).gte('created_at', from).eq('result_count', 0),
        db.from('search_requests').select('id', { count: 'exact', head: true }).eq('concierge_status', 'matched'),
        db.from('search_requests').select('id', { count: 'exact', head: true }).eq('concierge_status', 'fulfilled'),
        db.from('search_requests').select('created_at,first_contacted_at').gte('created_at', from).not('first_contacted_at', 'is', null),
        db.from('concierge_service_hours').select('*').order('iso_weekday'),
      ])
      if ([searches, zero, matched, fulfilled, calls, hours].some(result => result.error)) throw new Error('Could not read search counts')
      const times = (calls.data || []).map(row => (Date.parse(row.first_contacted_at) - Date.parse(row.created_at)) / 60000).sort((a, b) => a - b)
      const mid = Math.floor(times.length / 2)
      const median = times.length ? Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2) : null
      return conciergeJson({
        rows: results, total: count, hours: hours.data,
        stats: { searches: searches.count, zero: zero.count, matched: matched.count, fulfilled: fulfilled.count, median },
      })
    }

    if (input.action === 'hours') {
      if (!input.days.some(day => day.is_open)) return conciergeJson({ error: 'At least one service day must be open.' }, 400)
      const { error } = await db.from('concierge_service_hours').upsert(input.days)
      if (error) return conciergeJson({ error: 'Check the closing and opening times.' }, 400)
      return conciergeJson({ success: true })
    }

    const { data: rawRecord, error: readError } = await db.from('search_requests').select(columns).eq('id', input.id).maybeSingle()
    if (readError) throw new Error('Could not read concierge record')
    if (!rawRecord) return conciergeJson({ error: 'Search not found' }, 404)
    const current = rawRecord as unknown as {
      normalized_drug: string | null; query_text: string; sla_due_at: string | null;
      concierge_status: typeof statuses[number]; first_contacted_at: string | null;
    }
    if (input.action === 'detail') {
      const record = formatSearch(current)
      const { data: checks, error } = await db.from('offline_stock_checks').select('*')
        .eq('drug', record.drug || record.query).order('checked_at', { ascending: false }).limit(30)
      if (error) throw new Error('Could not read stock checks')
      return conciergeJson({ record, checks })
    }
    if (input.action === 'erase') {
      const guest = formatSearch(current).contactId
      const result = guest ? await db.from('guest_contacts').delete().eq('id', guest)
        : await db.from('search_requests').delete().eq('id', input.id)
      if (result.error) throw new Error('Could not erase concierge data')
      return conciergeJson({ success: true })
    }
    if (input.action === 'stock-check') {
      const { error } = await db.from('offline_stock_checks').insert({
        pharmacy_name: input.pharmacyName, pharmacy_phone: input.pharmacyPhone, area: input.area,
        drug: current.normalized_drug || current.query_text, has_stock: input.hasStock, price: input.price,
        checked_by: admin.user.id, search_request_id: input.id,
      })
      if (error) throw new Error('Could not log pharmacy stock check')
      return conciergeJson({ success: true })
    }

    const status = input.status
    const now = new Date()
    let due = current.sla_due_at
    if (status === 'not_needed') due = null
    if (status !== 'not_needed' && (!due || (status === 'new' && current.concierge_status !== 'new'))) {
      const hours = await db.from('concierge_service_hours').select('*')
      if (hours.error || !hours.data) throw new Error('Could not read service hours')
      due = conciergeDeadline(now, hours.data).dueAt.toISOString()
    }
    const patch = {
      concierge_status: status, sla_due_at: due, assigned_admin_id: admin.user.id,
      ...(input.pharmacyName !== undefined && { matched_pharmacy_name: input.pharmacyName || null }),
      ...(input.pharmacyPhone !== undefined && { matched_pharmacy_phone: input.pharmacyPhone || null }),
      ...(input.linkedPharmacyId !== undefined && { matched_pharmacy_id: input.linkedPharmacyId || null }),
      ...(input.price !== undefined && { price_quoted: input.price }),
      ...(input.notes !== undefined && { outcome_notes: input.notes }),
      ...(!current.first_contacted_at && status === 'calling' && { first_contacted_at: now.toISOString() }),
      ...(['fulfilled', 'no_stock_found', 'unreachable', 'cancelled'].includes(status) && { closed_at: now.toISOString() }),
    }
    const { data: updated, error: changeError } = await db.from('search_requests').update(patch).eq('id', input.id)
      .eq('concierge_status', current.concierge_status).select('id').maybeSingle()
    if (changeError) throw new Error('Could not update concierge record')
    if (!updated) return conciergeJson({ error: 'This record changed. Refresh and try again.' }, 409)
    if (status === 'new') await offerConciergeAlerts(db, input.id).catch(() => undefined)
    return conciergeJson({ success: true })
  } catch {
    return conciergeJson({ error: 'Could not complete the concierge action.' }, 503)
  }
}
