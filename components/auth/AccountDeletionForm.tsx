'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createClient } from '@/lib/supabase/client'

const pendingKey = 'stocmed:account-deletion'
type Outcome = 'deleted' | 'apple-manual' | 'reauth-failed' | 'retry'

export function AccountDeletionForm() {
  const [method, setMethod] = useState<'password' | 'apple' | 'google' | 'signed-out' | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('deletion')
    const id = url.searchParams.get('id')
    const client = createClient()
    if (id && id === sessionStorage.getItem(pendingKey) &&
        (result === 'deleted' || result === 'apple-manual' || result === 'reauth-failed' || result === 'retry')) {
      sessionStorage.removeItem(pendingKey)
      setOutcome(result)
      window.history.replaceState(null, '', url.pathname)
      if (result === 'deleted' || result === 'apple-manual') {
        void client.auth.signOut({ scope: 'local' })
        return
      }
    }

    void client.auth.getUser().then(({ data }) => {
      const providers = data.user?.identities?.map(identity => identity.provider)
      setMethod(!data.user ? 'signed-out' : providers?.includes('apple') ? 'apple'
        : providers?.includes('google') ? 'google' : 'password')
    }).catch(() => setMethod('signed-out'))
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!confirmed || busy) return
    setError('')
    setBusy(true)
    try {
      const response = await fetch('/api/privacy/delete-my-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, password: method === 'password' ? password : undefined }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if (result.authorizationUrl && result.id) {
        sessionStorage.setItem(pendingKey, result.id)
        window.location.assign(result.authorizationUrl)
        return
      }
      if (result.deleted !== true) throw new Error('Your deletion could not be confirmed.')
      await createClient().auth.signOut({ scope: 'local' })
      setOutcome('deleted')
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Account deletion could not be completed. Please retry.')
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  if (outcome === 'deleted' || outcome === 'apple-manual') return (
    <div role="status" className="space-y-3">
      <h2 className="font-semibold">Your account has been deleted</h2>
      {outcome === 'apple-manual' && <p>Apple did not return a token to revoke. Remove StocMed under Sign in with Apple in your <a className="underline" href="https://account.apple.com/">Apple Account settings</a>.</p>}
      <Link href="/" className="font-semibold text-primary">Return to StocMed</Link>
    </div>
  )

  return (
    <div className="space-y-4 text-sm leading-relaxed">
      {(outcome === 'retry' || outcome === 'reauth-failed') &&
        <p role="alert" className="text-danger">{outcome === 'retry'
          ? 'Deletion could not be completed. Retry or contact support.'
          : 'Reauthentication failed or expired. Start again and use the same account.'}</p>}
      {method === 'signed-out' && <Link href="/login?redirectTo=/account/delete" className="font-semibold text-primary">Sign in to delete your account</Link>}
      {method === null && <p role="status">Checking your account…</p>}
      {method && method !== 'signed-out' && (
        <form onSubmit={submit} className="space-y-4">
          <label className="flex min-h-11 items-start gap-3">
            <input type="checkbox" className="mt-1" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />
            <span>I understand that account deletion is permanent and prescriptions remain detached until their 1,830-day retention ends.</span>
          </label>
          {method === 'password' && <label className="block font-medium">Current password
            <Input type="password" autoComplete="current-password" value={password} required
              onChange={event => setPassword(event.target.value)} disabled={busy} className="mt-1" />
          </label>}
          {error && <p role="alert" className="text-danger">{error}</p>}
          <Button type="submit" variant="destructive" disabled={!confirmed || busy}>
            {busy ? 'Checking…' : method === 'apple' ? 'Reauthenticate with Apple to delete'
              : method === 'google' ? 'Reauthenticate with Google to delete' : 'Delete account'}
          </Button>
        </form>
      )}
    </div>
  )
}
