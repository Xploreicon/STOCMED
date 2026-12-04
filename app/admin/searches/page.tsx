import { notFound, redirect } from 'next/navigation'
import { getAuthorizedAdmin } from '@/lib/admin/authorization'
import SearchesManager from './searches-manager'

export const dynamic = 'force-dynamic'

export default async function AdminSearches({ searchParams }: { searchParams: { record?: string } }) {
  if (process.env.CONCIERGE_ENABLED !== 'true') notFound()
  const admin = await getAuthorizedAdmin()
  if ('error' in admin) redirect('/admin')
  return <SearchesManager initialId={searchParams.record} />
}
