'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { conciergeCopy as copy } from '@/lib/concierge/copy'

type Stage = 'search' | 'contact' | 'code' | 'results' | 'return' | 'return-code'
type Pharmacy = { id: string; price?: number | null; pharmacy?: string; address?: string; medicine?: string; strength?: string }
type Result = { id?: string; pharmacies?: Pharmacy[]; callback?: string; phoneMasked?: string; safety?: boolean }

export default function ConciergeSearch({ source, returningPhoneEnabled }: { source: string; returningPhoneEnabled: boolean }) {
  const [stage, setStage] = useState<Stage>('search')
  const [query, setQuery] = useState('')
  const [details, setDetails] = useState({ name: '', phone: '', email: '', area: '', prescription: '', consent: false })
  const [challenge, setChallenge] = useState<{ id: string; outage: boolean }>()
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Result>()
  const [replaces, setReplaces] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setReady(true)
    try {
      const saved = window.sessionStorage.getItem('stocmed:concierge-search')
      if (!saved) return
      window.sessionStorage.removeItem('stocmed:concierge-search')
      const intent = JSON.parse(saved)
      if (typeof intent.query === 'string') setQuery(intent.query.slice(0, 160))
      if (typeof intent.area === 'string') setDetails(current => ({ ...current, area: intent.area.slice(0, 160) }))
    } catch { /* Keep manual search available. */ }
  }, [])

  async function call(action: string, data: object) {
    const output = await fetch('/api/concierge', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    })
    const body = await output.json()
    if (!output.ok) throw new Error(body.error || copy.unavailable)
    return body
  }

  function field<K extends keyof typeof details>(key: K, value: (typeof details)[K]) {
    setDetails(current => ({ ...current, [key]: value }))
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (stage === 'contact' && !details.consent) {
      setError(copy.consentRequired)
      return
    }
    setBusy(true)
    setError('')
    try {
      if (stage === 'search') {
        const response = await call('search', { query, source })
        if (response.safety) { setResult(response); setStage('results') }
        else {
          try {
            const saved = JSON.parse(window.localStorage.getItem('stocmed:userLocation') || 'null')
            if (!details.area && Number.isFinite(saved?.latitude) && Number.isFinite(saved?.longitude)
              && typeof saved.label === 'string' && saved.label !== 'your current location') {
              field('area', saved.label.slice(0, 160))
            }
          } catch { /* Manual area entry stays available. */ }
          setStage('contact')
        }
      } else if (stage === 'contact' || stage === 'return') {
        const response = stage === 'contact' ? await call('send', details) : await call('return-send', { phone: details.phone })
        setChallenge({ id: response.challengeId, outage: !!response.smsUnavailable })
        setCode('')
        setStage(stage === 'contact' ? 'code' : 'return-code')
      } else if (stage === 'return-code' && challenge) {
        await call('return-verify', { phone: details.phone, challengeId: challenge.id, code })
        window.location.assign('/find/history')
      } else if (stage === 'code' && challenge) {
        const response = await call('submit', { ...details, query, source, replaces, challengeId: challenge.id, code: code || undefined })
        setResult(response)
        setStage('results')
      }
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : copy.unavailable)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-xl px-5 py-10 text-ink">
      <Link href="/" className="inline-flex min-h-11 items-center font-medium text-primary">StocMed</Link>
      <h1 className="text-3xl font-semibold">{copy.title}</h1>
      <p className="mt-2 text-sm text-ink-muted">{copy.intro}</p>
      {stage !== 'results' && (
        <form className="mt-7 space-y-4" onSubmit={handleSubmit}>
          {stage === 'search' && (
            <label className="block space-y-1">{copy.medicine}<Input className="min-h-11 text-base" required maxLength={160} value={query} onChange={event => setQuery(event.target.value)} /></label>
          )}
          {stage === 'contact' && (
            <fieldset className="space-y-4">
              <legend className="text-lg font-semibold">{copy.contact}</legend>
              <label className="block space-y-1">{copy.name}<Input autoComplete="name" className="min-h-11 text-base" required maxLength={160} value={details.name} onChange={event => field('name', event.target.value)} /></label>
              <label className="block space-y-1">{copy.phone}<Input className="min-h-11 text-base" autoComplete="tel" type="tel" required maxLength={32} value={details.phone} onChange={event => field('phone', event.target.value)} /></label>
              <label className="block space-y-1">{copy.email}<Input autoComplete="email" className="min-h-11 text-base" type="email" maxLength={254} value={details.email} onChange={event => field('email', event.target.value)} /></label>
              <label className="block space-y-1">{copy.area}<Input autoComplete="address-level2" className="min-h-11 text-base" maxLength={160} value={details.area} onChange={event => field('area', event.target.value)} /></label>
              <label className="block space-y-1">{copy.prescription}
                <select className="block min-h-11 w-full rounded-md border border-border bg-white px-3 text-base" required value={details.prescription} onChange={event => field('prescription', event.target.value)}>
                  <option value="" disabled>{copy.choosePrescriptionAnswer}</option>
                  {Object.entries(copy.answers).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input type="checkbox" className="mt-1 size-5 shrink-0" checked={details.consent} onChange={event => field('consent', event.target.checked)} />
                <span>{copy.consent}</span>
              </label>
              <Link href="/privacy" className="inline-flex min-h-11 items-center text-sm text-primary underline">{copy.privacy}</Link>
            </fieldset>
          )}
          {stage === 'return' && (
            <label className="block space-y-1">{copy.phone}<Input className="min-h-11 text-base" autoComplete="tel" type="tel" required maxLength={32} value={details.phone} onChange={event => field('phone', event.target.value)} /></label>
          )}
          {(stage === 'code' || stage === 'return-code') && (challenge?.outage
            ? <p role="status">{copy.smsUnavailable}</p>
            : <label className="block space-y-1">{copy.code}<Input className="min-h-11 text-base" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value)} /></label>)}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button type="submit" disabled={busy || !ready} className="min-h-11 w-full">
            {stage === 'search' ? copy.search : stage === 'contact' || stage === 'return' ? copy.sendCode
              : challenge?.outage ? copy.continueUnverified : stage === 'return-code' ? copy.returning : copy.verify}
          </Button>
          {stage === 'search' && returningPhoneEnabled && <Button type="button" disabled={!ready} variant="outline" className="min-h-11 w-full" onClick={() => { setError(''); setStage('return') }}>{copy.returning}</Button>}
          {(stage === 'code' || stage === 'return-code') && <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => { setError(''); setStage(stage === 'code' ? 'contact' : 'return') }}>{copy.changePhone}</Button>}
        </form>
      )}
      {stage === 'results' && result && (
        <section className="mt-7 space-y-4" aria-live="polite">
          {result.safety ? <p>{copy.safety}</p> : result.callback ? (
            <div className="space-y-2">
              <h2 className="text-lg font-semibold">{copy.noResults}</h2>
              <p>{copy.callback} <strong>{result.phoneMasked}</strong>.</p>
              <p className="font-medium">{result.callback}</p>
              <button type="button" className="min-h-11 text-primary underline" onClick={() => { setReplaces(result.id); setStage('contact') }}>{copy.changePhone}</button>
            </div>
          ) : (
            <ul className="space-y-3">
              {result.pharmacies?.map(item => <li key={item.id} className="rounded-card border border-border p-4">
                <h2 className="font-semibold">{item.pharmacy}</h2>
                <p>{item.medicine} {item.strength}</p>
                <p>{item.address}</p>
                {item.price != null && <p>{new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(item.price)}</p>}
              </li>)}
            </ul>
          )}
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => { setReplaces(undefined); setStage('search') }}>{copy.newSearch}</Button>
        </section>
      )}
    </main>
  )
}
