import { describe, expect, it, vi } from 'vitest'
import type { User } from '@supabase/supabase-js'
import { ensurePharmacyRecord } from '@/lib/pharmacy'

const pharmacy = { id: 'test-pharmacy' }

function lookup(userMetadata: User['user_metadata']) {
  const rpc = vi.fn().mockResolvedValue({ data: pharmacy, error: null })
  const updateUser = vi.fn().mockResolvedValue({ error: null })
  const client = { rpc, auth: { updateUser } } as unknown as Parameters<typeof ensurePharmacyRecord>[0]
  const user = { user_metadata: userMetadata } as User
  return { result: ensurePharmacyRecord(client, user), rpc, updateUser }
}

describe('looking up an existing pharmacy', () => {
  it('uses the owner RPC without an auth write when the profile metadata is current', async () => {
    const { result, rpc, updateUser } = lookup({ pharmacy_id: pharmacy.id })
    await expect(result).resolves.toEqual(pharmacy)
    expect(rpc).toHaveBeenCalledWith('get_authenticated_pharmacy_profile')
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('still fixes a stale pharmacy ID and clears a pending registration', async () => {
    const { result, updateUser } = lookup({ pharmacy_id: 'old-id', pharmacy_profile: { pharmacy_name: 'Draft' } })
    await expect(result).resolves.toEqual(pharmacy)
    expect(updateUser).toHaveBeenCalledWith({ data: { pharmacy_id: pharmacy.id, pharmacy_profile: null } })
  })
})
