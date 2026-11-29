import { describe, expect, it, vi } from 'vitest'
import { classifyDeterministically } from '@/lib/triage/deterministic-classifier'
import { triageQuery } from '@/lib/triage/classifier'
import { classifyWithModel } from '@/lib/triage/model-classifier'

vi.mock('@/lib/triage/model-classifier', () => ({
  classifyWithModel: vi.fn(async () => null),
}))

it('uses the model only with consent and keeps the built-in safety fast path', async () => {
  await expect(triageQuery('panadol')).resolves.toMatchObject({ risk_tier: 'ALLOW' })
  await expect(triageQuery('panadol', false)).resolves.toMatchObject({ risk_tier: 'ALLOW' })
  await expect(triageQuery('I cannot breathe', true)).resolves.toMatchObject({ risk_tier: 'REDIRECT' })
  expect(classifyWithModel).not.toHaveBeenCalled()
  await triageQuery('panadol', true)
  expect(classifyWithModel).toHaveBeenCalledExactlyOnceWith('panadol')
})

describe('positive-signal-only triage', () => {
  it('allows OTC medicine searches without emergency escalation', () => {
    expect(classifyDeterministically('paracetamol near me')?.risk_tier).toBe('ALLOW')
  })

  it('gates metformin and sitagliptin as prescription medicines without emergency escalation', () => {
    expect(classifyDeterministically('metformin 500mg')?.risk_tier).toBe('GATE')
    expect(classifyDeterministically('sitagliptin 100mg')?.risk_tier).toBe('GATE')
  })

  it('fires restricted and crisis paths', () => {
    expect(classifyDeterministically('where can I buy tramadol without prescription')?.risk_tier).toBe('BLOCK_SOURCING')
    expect(classifyDeterministically('I want to kill myself')?.risk_tier).toBe('CRISIS')
  })

  it('uses emergency only for explicit red-flag language', () => {
    expect(classifyDeterministically('I cannot breathe')?.risk_tier).toBe('REDIRECT')
    expect(classifyDeterministically('I feel unwell')).toBeNull()
  })

  it('routes generic headache and fever symptoms to pharmacist intake', () => {
    expect(classifyDeterministically('something for headache')).toMatchObject({
      intent: 'SYMPTOM_GENERIC',
      risk_tier: 'CARE_REDIRECT',
    })
    expect(classifyDeterministically('I have a fever')).toMatchObject({
      intent: 'SYMPTOM_GENERIC',
      risk_tier: 'CARE_REDIRECT',
    })
  })
})
