import { describe, expect, it } from 'vitest'
import { mapCustomContentLoadError } from '@/utils/viewerLoadOutcome'

describe('mapCustomContentLoadError probeOutcome', () => {
  const probe = { recoverable: false as boolean | 'probe_failed', candidateCount: 0 }
  it.each([
    ['no_sibling', probe],
    ['lookup_failed', { ...probe, recoverable: 'probe_failed' as const }],
    ['lookup_truncated', { recoverable: true, candidateCount: 1, truncated: true }],
    ['multiple_siblings', { recoverable: true, candidateCount: 2 }],
    ['sibling_unreadable', { recoverable: true, candidateCount: 1 }],
  ])('says %s', (expected, probeResult) => {
    expect(mapCustomContentLoadError({ directFetchStatus: 'not_found', probeResult })?.probeOutcome).toBe(expected)
  })

  it('says nothing when no probe ran', () => {
    expect(mapCustomContentLoadError({ directFetchStatus: 'other_error' })).not.toHaveProperty('probeOutcome')
  })
})
