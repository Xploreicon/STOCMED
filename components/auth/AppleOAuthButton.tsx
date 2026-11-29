'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { Capacitor } from '@capacitor/core'
import { createClient } from '@/lib/supabase/client'

export function AppleOAuthButton({
  next,
  onError,
}: {
  next?: string | null
  onError?: (message: string) => void
}) {
  const [isWeb, setIsWeb] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setIsWeb(!Capacitor.isNativePlatform())
  }, [])

  if (!isWeb) return null

  async function continueWithApple() {
    setLoading(true)
    onError?.('')
    try {
      const callback = new URL('/auth-callback', window.location.origin)
      if (next?.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
        callback.searchParams.set('next', next)
      }
      const { error } = await createClient().auth.signInWithOAuth({
        provider: 'apple',
        options: { redirectTo: callback.toString() },
      })
      if (!error) return
    } catch {
      // The user can retry without exposing details of provider configuration.
    }
    setLoading(false)
    onError?.('Apple sign-in could not be started. Please try again.')
  }

  return (
    <button
      type="button"
      aria-label="Continue with Apple"
      className="mt-3 flex h-12 w-full items-center justify-center rounded-button bg-black disabled:opacity-60"
      disabled={loading}
      onClick={continueWithApple}
    >
      <Image src="/auth/continue-with-apple.png" width={320} height={48} alt="" unoptimized
        className="h-full w-auto max-w-full object-contain" />
    </button>
  )
}
