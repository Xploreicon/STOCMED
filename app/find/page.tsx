import { notFound } from 'next/navigation'
import ConciergeSearch from './search-form'
import { goodSource, isReturningPhoneSignInEnabled } from '@/lib/concierge/service'

export const dynamic = 'force-dynamic'

export default function FindMedicine({ searchParams }: { searchParams: { src?: string; q?: string } }) {
  if (process.env.CONCIERGE_ENABLED !== 'true') notFound()
  return <ConciergeSearch source={goodSource(searchParams.src)} returningPhoneEnabled={isReturningPhoneSignInEnabled()} />
}
