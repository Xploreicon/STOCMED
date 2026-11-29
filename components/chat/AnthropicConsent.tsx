import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function AnthropicConsent({
  allowed,
  onChange,
}: {
  allowed: boolean
  onChange: (allowed: boolean) => void
}) {
  return (
    <section aria-labelledby="anthropic-consent-heading" className="space-y-2 rounded-lg border border-border bg-white p-3 text-sm">
      <h2 id="anthropic-consent-heading" className="font-semibold text-ink">Optional AI replies</h2>
      <p className="text-ink-muted">
        If you allow sharing, StocMed sends the current chat message or medicine query to Anthropic (Claude)
        for safety checks and to help generate replies. Text you enter can include health information.
        Keep names, contact details and prescription details out of chat.
      </p>
      <p className="text-ink-muted">
        Sharing starts off each time you open chat. You can stop it here at any time.
        Medicine search works with sharing off. <Link href="/privacy" className="underline">Privacy policy</Link>
      </p>
      <p aria-live="polite" className="text-ink-muted">Sharing with Anthropic is {allowed ? 'on' : 'off'}.</p>
      <Button type="button" variant="outline" className="min-h-11 whitespace-normal" onClick={() => onChange(!allowed)}>
        {allowed ? 'Stop sharing with Anthropic' : 'Allow sharing with Anthropic'}
      </Button>
    </section>
  )
}
