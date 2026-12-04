'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const statuses = ['not_needed', 'new', 'calling', 'matched', 'fulfilled', 'no_stock_found', 'unreachable', 'cancelled']
const selectClass = 'min-h-10 rounded-md border border-border bg-white px-2'
const blank = { status: '', from: '', to: '', source: '', drug: '', zero: false }
type Tab = 'all' | 'queue' | 'people'
type Row = {
  id: string; query: string; drug?: string; count: number; name?: string; phone?: string; email?: string;
  phoneVerified?: boolean; area?: string; source: string; prescription?: string; status: string;
  due?: string; time: string; matchedPharmacyName?: string; matchedPharmacyPhone?: string;
  matchedPharmacyId?: string; price?: number; notes?: string; contactId?: string;
}
type Person = {
  id?: string; user_id?: string; full_name?: string; phone_e164?: string; phone?: string;
  email?: string; search_requests?: Array<{ id: string; query_text: string }>;
}
type Day = { iso_weekday: number; is_open: boolean; opens_at: string; closes_at: string }
type StockCheck = { id: string; pharmacy_name: string; checked_at: string; has_stock: boolean; price?: number }
type List = { rows?: Row[]; people?: Person[]; total?: number; hours?: Day[];
  stats?: { searches: number; zero: number; matched: number; fulfilled: number; median: number | null } }

const toLocal = (time: string) => new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Lagos',
}).format(new Date(time))

async function adminRequest(data: object) {
  const response = await fetch('/api/admin/concierge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.error || 'The concierge request failed.')
  }
  return response
}

export default function SearchesManager({ initialId }: { initialId?: string }) {
  const [tab, setTab] = useState<Tab>('all')
  const [filter, setFilter] = useState(blank)
  const [appliedFilter, setAppliedFilter] = useState(blank)
  const [page, setPage] = useState(0)
  const [list, setList] = useState<List>({})
  const [selected, setSelected] = useState<Row>()
  const [checks, setChecks] = useState<StockCheck[]>([])
  const [hours, setHours] = useState<Day[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const listArgs = useCallback(() => ({
    action: 'list', tab, page,
    ...Object.fromEntries(Object.entries(appliedFilter).filter(([, value]) => !!value)),
  }), [appliedFilter, page, tab])

  const refresh = useCallback(async () => {
    const data: List = await (await adminRequest(listArgs())).json()
    setList(data)
    if (data.hours) setHours(data.hours)
  }, [listArgs])

  const detail = useCallback(async (id: string) => {
    const data = await (await adminRequest({ action: 'detail', id })).json()
    setSelected(data.record)
    setChecks(data.checks)
  }, [])

  useEffect(() => {
    let current = true
    async function load() {
      try {
        const data: List = await (await adminRequest(listArgs())).json()
        if (!current) return
        setList(data)
        if (data.hours) setHours(data.hours)
      } catch {
        if (current) setError('Searches could not be loaded.')
      }
    }
    void load()
    return () => { current = false }
  }, [listArgs])

  useEffect(() => {
    if (initialId) void detail(initialId).catch(() => setError('This search could not be loaded.'))
  }, [detail, initialId])

  async function act(data: object, reloadId?: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await adminRequest(data)
      if (reloadId) await detail(reloadId)
      await refresh()
      setNotice('Saved')
      return true
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function download() {
    try {
      const response = await adminRequest({ ...listArgs(), csv: true })
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'stocmed-searches.csv'
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not export searches.')
    }
  }

  function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const form = new FormData(event.currentTarget)
    void act({
      action: 'update', id: selected.id, status: form.get('status'),
      pharmacyName: form.get('pharmacyName'), pharmacyPhone: form.get('pharmacyPhone'),
      linkedPharmacyId: form.get('linkedPharmacyId'), price: form.get('price') ? Number(form.get('price')) : null,
      notes: form.get('notes'),
    }, selected.id)
  }

  function logCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const element = event.currentTarget
    const form = new FormData(element)
    void act({
      action: 'stock-check', id: selected.id, pharmacyName: form.get('name'), pharmacyPhone: form.get('phone'),
      area: form.get('area'), hasStock: form.get('stock') === 'yes', price: form.get('price') ? Number(form.get('price')) : null,
    }, selected.id).then(saved => { if (saved) element.reset() })
  }

  const tabNames: Record<Tab, string> = { all: 'All searches', queue: 'Concierge queue', people: 'People' }

  return (
    <div className="mx-auto max-w-screen-2xl space-y-5 p-5">
      <h1 className="text-2xl font-semibold">Searches</h1>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {list.stats && <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[['Searches today', list.stats.searches], ['Zero results today', list.stats.zero], ['Matched', list.stats.matched],
          ['Fulfilled', list.stats.fulfilled], ['Median first call today', list.stats.median == null ? '—' : list.stats.median + ' min']].map(([label, value]) =>
          <div key={label} className="rounded-card border border-border p-3"><dt className="text-sm">{label}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}
      </dl>}
      <nav aria-label="Search views" className="flex flex-wrap gap-2">
        {(Object.keys(tabNames) as Tab[]).map(key => <Button key={key} variant={key === tab ? 'default' : 'outline'} aria-pressed={key === tab}
          onClick={() => { setTab(key); setPage(0); setSelected(undefined) }}>{tabNames[key]}</Button>)}
      </nav>
      {tab !== 'people' && <>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setPage(0); setAppliedFilter(filter) }}>
          <label>Status <select className={selectClass} value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}>
            <option value="">All</option>{statuses.map(s => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}</select></label>
          {(['from', 'to', 'source', 'drug'] as const).map(key => <label key={key} className="capitalize">{key}
            <Input className="min-w-32" type={key === 'from' || key === 'to' ? 'date' : 'text'} value={filter[key]} onChange={e => setFilter({ ...filter, [key]: e.target.value })} /></label>)}
          <label className="inline-flex min-h-10 items-center gap-2"><input type="checkbox" checked={filter.zero} onChange={e => setFilter({ ...filter, zero: e.target.checked })} /> Zero results only</label>
          <Button type="submit">Apply filters</Button>
          <Button type="button" variant="outline" onClick={download}>Export CSV</Button>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{['Time', 'Drug', 'Results', 'Name', 'Phone', 'Email', 'Area', 'Source', 'Prescription', 'Status', 'Time left to SLA'].map(col => <th key={col} scope="col" className="p-2">{col}</th>)}</tr></thead>
          <tbody>{list.rows?.map(row => {
            const minutes = row.due ? Math.ceil((Date.parse(row.due) - Date.now()) / 60000) : null
            const overdue = minutes !== null && minutes <= 0 && ['new', 'calling'].includes(row.status)
            return <tr key={row.id} className="border-t border-border">
              <td className="p-2">{toLocal(row.time)}</td>
              <td className="p-2"><button type="button" className="text-primary underline" onClick={() => void detail(row.id).catch(() => setError('Search could not be loaded.'))}>{row.drug || row.query}</button></td>
              {[row.count, row.name, row.phone, row.email, row.area, row.source, row.prescription, row.status].map((value, index) => <td key={index} className="p-2">{value ?? '—'}</td>)}
              <td className={overdue ? 'p-2 font-semibold text-danger' : 'p-2'}>{overdue ? 'Overdue' : minutes == null || row.status === 'not_needed' ? '—' : Math.max(0, minutes) + ' min'}</td>
            </tr>
          })}</tbody>
        </table></div>
      </>}
      {tab === 'people' && <ul className="space-y-3">{list.people?.map((person, index) => <li key={person.id || person.user_id || index} className="rounded-card border border-border p-3">
        <p className="font-semibold">{person.full_name}</p><p>{person.phone_e164 || person.phone} · {person.email}</p>
        <ul>{person.search_requests?.map(item => <li key={item.id}>{item.query_text}</li>)}</ul>
      </li>)}</ul>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</Button>
        <Button type="button" variant="outline" disabled={tab === 'people' ? (list.people?.length || 0) < 50 : (list.total || 0) <= (page + 1) * 50} onClick={() => setPage(n => n + 1)}>Next</Button>
      </div>
      {selected && <section className="space-y-4 rounded-card border border-border p-4" aria-label="Search record">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{selected.drug || selected.query}</h2>
          <Button variant="outline" onClick={() => setSelected(undefined)}>Close record</Button></div>
        <p>{selected.name} · {selected.email} · {selected.phoneVerified === false ? 'Phone unverified' : 'Patient contact'}</p>
        {selected.phone && /^\+234[0-9]{10}$/.test(selected.phone) && <div className="flex gap-4 text-primary">
          <a className="underline" href={'tel:' + selected.phone}>Call</a>
          <a className="underline" href={'https://wa.me/' + selected.phone.slice(1) + '?text=' + encodeURIComponent('Hello, this is the StocMed team following up on your request.')} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>}
        <form key={selected.id} className="grid gap-3 md:grid-cols-2" onSubmit={saveRecord}>
          <label>Status<select name="status" className={selectClass + ' block w-full'} defaultValue={selected.status}>{statuses.map(s => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}</select></label>
          <label>Matched pharmacy name<Input name="pharmacyName" defaultValue={selected.matchedPharmacyName ?? ''} /></label>
          <label>Matched pharmacy phone<Input name="pharmacyPhone" type="tel" defaultValue={selected.matchedPharmacyPhone ?? ''} /></label>
          <label>Onboarded pharmacy ID (optional)<Input name="linkedPharmacyId" defaultValue={selected.matchedPharmacyId ?? ''} /></label>
          <label>Quoted price (₦)<Input name="price" type="number" min="0" step="0.01" defaultValue={selected.price ?? ''} /></label>
          <label>Outcome notes<textarea name="notes" className="block w-full rounded-md border border-border p-2" defaultValue={selected.notes ?? ''} /></label>
          <Button type="submit" disabled={busy}>Save follow-up</Button>
        </form>
        <h3 className="font-semibold">Log a pharmacy call</h3>
        <form className="grid gap-3 md:grid-cols-2" onSubmit={logCheck}>
          <label>Pharmacy name<Input name="name" required /></label><label>Pharmacy phone (+234)<Input name="phone" type="tel" required /></label>
          <label>Area<Input name="area" required /></label><label>Has stock<select name="stock" className={selectClass + ' block w-full'}><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label>Price (₦)<Input name="price" type="number" min="0" step="0.01" /></label>
          <Button type="submit" disabled={busy}>Log pharmacy call</Button>
        </form>
        <h3 className="font-semibold">Earlier stock checks for this drug</h3>
        <ul>{checks.map(check => <li key={check.id}>{toLocal(check.checked_at)} · {check.pharmacy_name} · {check.has_stock ? 'In stock' : 'No stock'} {check.price != null && '· ₦' + check.price}</li>)}</ul>
        <Button variant="outline" disabled={busy} onClick={() => {
          if (window.confirm(selected.contactId ? 'Erase this guest contact and all of its concierge searches?' : 'Erase this concierge search?')) {
            void act({ action: 'erase', id: selected.id }).then(saved => { if (saved) setSelected(undefined) })
          }
        }}>Erase concierge data</Button>
      </section>}
      {hours.length > 0 && <details className="rounded-card border border-border p-4">
        <summary className="font-semibold">Service hours (Africa/Lagos)</summary>
        <form className="mt-3 space-y-3" onSubmit={event => {
          event.preventDefault()
          void act({ action: 'hours', days: hours.map(day => ({ ...day, opens_at: day.opens_at.slice(0, 5), closes_at: day.closes_at.slice(0, 5) })) })
        }}>
          {hours.map((day, index) => <div key={day.iso_weekday} className="flex flex-wrap items-center gap-3">
            <label><input type="checkbox" checked={day.is_open} onChange={e => setHours(current => current.map(item => item.iso_weekday === day.iso_weekday ? { ...item, is_open: e.target.checked } : item))} /> {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][index]}</label>
            {(['opens_at', 'closes_at'] as const).map(field => <label key={field}>{field === 'opens_at' ? 'Open' : 'Close'} <input type="time" required value={day[field].slice(0, 5)}
              onChange={e => setHours(current => current.map(item => item.iso_weekday === day.iso_weekday ? { ...item, [field]: e.target.value } : item))} /></label>)}
          </div>)}
          <Button type="submit" disabled={busy}>Save service hours</Button>
        </form>
      </details>}
    </div>
  )
}
