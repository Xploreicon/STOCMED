import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getConciergeDb } from '@/lib/concierge/service'
import { conciergeCopy as copy } from '@/lib/concierge/copy'

export const dynamic = 'force-dynamic'

export default async function ConciergeHistory() {
  const db = getConciergeDb()
  if (!db) notFound()
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) redirect('/find')
  const { data: profile } = await db.from('users').select('role').eq('user_id', user.id).maybeSingle()
  if (profile?.role !== 'patient') notFound()
  const { data: contacts, error } = await db.from('guest_contacts').select('id').eq('user_id', user.id).eq('phone_verified', true)
  const ids = contacts?.map(contact => contact.id) || []
  const result = ids.length ? await db.from('search_requests').select('id,query_text,location,result_count,created_at')
    .in('guest_contact_id', ids).eq('guest_phone_verified', true).order('created_at', { ascending: false }).limit(100) : null
  return (
    <main className="mx-auto max-w-xl space-y-4 px-5 py-10">
      <h1 className="text-2xl font-semibold">My medicine searches</h1>
      {error || result?.error ? <p role="alert">{copy.unavailable}</p> :
        <ul className="space-y-3">{result?.data?.map(item => <li key={item.id} className="rounded-card border border-border p-4">
          <p className="font-medium">{item.query_text}</p>
          <p>{item.location} · {item.result_count} results</p>
        </li>)}</ul>}
      <Link href="/find" className="text-primary underline">{copy.newSearch}</Link>
    </main>
  )
}
