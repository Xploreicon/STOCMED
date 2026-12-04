import 'server-only'

async function termii(path: string, body: Record<string, unknown>) {
  const key = process.env.TERMII_API_KEY
  if (!key) throw new Error('SMS configuration unavailable')
  const base = (process.env.TERMII_BASE_URL || 'https://api.ng.termii.com').replace(/\/$/, '')
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, api_key: key }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  return { ok: response.ok, data: await response.json().catch(() => ({})) }
}

export async function sendGuestCode(phone: string) {
  const sender = process.env.TERMII_SENDER_ID
  if (!sender) throw new Error('SMS sender unavailable')
  const { ok, data } = await termii('/api/sms/otp/send', {
    message_type: 'NUMERIC',
    to: phone.slice(1),
    from: sender,
    channel: 'dnd',
    pin_attempts: 5,
    pin_time_to_live: 5,
    pin_length: 6,
    pin_placeholder: '< 1234 >',
    message_text: 'Your StocMed verification code is < 1234 >. It expires in 5 minutes.',
    pin_type: 'NUMERIC',
  })
  if (!ok || typeof data.pinId !== 'string' || !data.pinId) throw new Error('SMS provider unavailable')
  return data.pinId as string
}

export async function verifyGuestCode(providerReference: string, code: string) {
  const { ok, data } = await termii('/api/sms/otp/verify', { pin_id: providerReference, pin: code })
  return ok && (data.verified === true || data.verified === 'True' || data.verified === 'true')
}

export async function sendAuthCode(phone: string, otp: string) {
  const sender = process.env.TERMII_SENDER_ID
  if (!sender) throw new Error('SMS sender unavailable')
  const { ok, data } = await termii('/api/sms/send', {
    to: phone.slice(1), from: sender, type: 'plain', channel: 'dnd',
    sms: 'Your StocMed sign-in code is ' + otp + '. Do not share it.',
  })
  if (!ok || !(data.message_id || data.messageId)) throw new Error('SMS provider unavailable')
}
