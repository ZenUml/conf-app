import { describe, expect, it } from 'vitest'
import { isDecemberEmergencyBudgetActive } from '@/lib/octoberBudgetWindow.js'
import {
  DECEMBER_EMERGENCY_EVENTS,
  DECEMBER_EMERGENCY_RATE,
  USER_COHORT_RATE,
  decemberEmergencyFactor,
  decideDecemberEmergencySample,
  isUserInSampleCohort,
  userSampleBucket,
  userCohortSample,
} from '@/lib/decemberEmergencySampling.js'

import vectors from './fixtures/user-cohort-vectors.json'

const DEC = Date.parse('2026-12-10T00:00:00Z')
const NOV = Date.parse('2026-11-30T23:59:59.999Z')
const JAN = Date.parse('2027-01-01T00:00:00Z')

describe('December 2026 emergency window', () => {
  it('is active for the UTC calendar month of December 2026 only', () => {
    expect(isDecemberEmergencyBudgetActive(NOV)).toBe(false)
    expect(isDecemberEmergencyBudgetActive(Date.parse('2026-12-01T00:00:00Z'))).toBe(true)
    expect(isDecemberEmergencyBudgetActive(Date.parse('2026-12-31T23:59:59.999Z'))).toBe(true)
    expect(isDecemberEmergencyBudgetActive(JAN)).toBe(false)
  })
})

describe('stable per-user cohort', () => {
  it('puts the same user always in or always out', () => {
    for (const id of ['557058:aaaa', '712020:bbbb', '5d6e319a34b3']) {
      const first = isUserInSampleCohort(id, 0.1)
      for (let i = 0; i < 5; i++) expect(isUserInSampleCohort(id, 0.1)).toBe(first)
    }
  })

  it('keeps about 10% of users and nests: a 10% user is also in any larger cohort', () => {
    const ids = Array.from({ length: 20000 }, (_, i) => `712020:${i.toString(16)}-acct`)
    const share = ids.filter(id => isUserInSampleCohort(id, 0.1)).length / ids.length
    expect(share).toBeGreaterThan(0.09)
    expect(share).toBeLessThan(0.11)
    // Ids that differ only in the last characters must spread too.
    const close = Array.from({ length: 2000 }, (_, i) => `712020:acct-${i}`)
    const closeShare = close.filter(id => isUserInSampleCohort(id, 0.1)).length / close.length
    expect(closeShare).toBeGreaterThan(0.08)
    expect(closeShare).toBeLessThan(0.12)
    for (const id of ids.slice(0, 500)) {
      if (isUserInSampleCohort(id, 0.1)) expect(isUserInSampleCohort(id, 0.5)).toBe(true)
      expect(userSampleBucket(id)).toBeGreaterThanOrEqual(0)
      expect(userSampleBucket(id)).toBeLessThan(1)
    }
  })

  it('applies only in December: outside the window every user is kept at rate 1', () => {
    const out = Array.from({ length: 200 }, (_, i) => `u-${i}`).find(id => !isUserInSampleCohort(id, USER_COHORT_RATE))!
    const inside = Array.from({ length: 200 }, (_, i) => `u-${i}`).find(id => isUserInSampleCohort(id, USER_COHORT_RATE))!
    expect(userCohortSample(out, NOV)).toEqual({ keep: true, rate: 1 })
    expect(userCohortSample(out, DEC)).toEqual({ keep: false, rate: USER_COHORT_RATE })
    expect(userCohortSample(inside, DEC)).toEqual({ keep: true, rate: USER_COHORT_RATE })
    expect(userCohortSample(inside, JAN)).toEqual({ keep: true, rate: 1 })
  })

  it('samples a viewer with no account id per occurrence at the same rate', () => {
    expect(userCohortSample(undefined, DEC, () => 0.05)).toEqual({ keep: true, rate: USER_COHORT_RATE })
    expect(userCohortSample(null, DEC, () => 0.5)).toEqual({ keep: false, rate: USER_COHORT_RATE })
  })
})

describe('fixed-ID golden vectors (shared with .claude/skills/mixpanel/scripts/user_cohort.py)', () => {
  it('reproduces every bucket and 10% membership exactly', () => {
    expect(vectors.length).toBeGreaterThan(40)
    for (const v of vectors) {
      expect(userSampleBucket(v.id)).toBe(v.bucket)
      expect(isUserInSampleCohort(v.id, 0.1)).toBe(v.in_10pct)
    }
  })

  it('membership does not drift: same decision on every call, whatever the random input', () => {
    // The helper takes only the account id: no macro, event, site or experiment
    // arm enters the decision, so macro_viewed and page_editor_opened select the
    // same users on every site.
    for (const v of vectors.filter(x => x.id)) {
      for (const r of [0, 0.05, 0.5, 0.999]) {
        expect(userCohortSample(v.id, DEC, () => r)).toEqual({ keep: v.in_10pct, rate: USER_COHORT_RATE })
      }
    }
  })
})

describe('extra 10% for the listed events', () => {
  it('covers exactly the five named events, in December only', () => {
    expect([...DECEMBER_EMERGENCY_EVENTS].sort()).toEqual([
      'diagram_audience_registration_succeeded',
      'macro_icon_requested',
      'png_export_state_changed',
      'related_diagrams_lookup_succeeded',
      'related_token_indicators_shown',
    ])
    for (const name of DECEMBER_EMERGENCY_EVENTS) {
      expect(decemberEmergencyFactor(name, DEC)).toBe(DECEMBER_EMERGENCY_RATE)
      expect(decemberEmergencyFactor(name, NOV)).toBe(1)
      expect(decemberEmergencyFactor(name, JAN)).toBe(1)
    }
  })

  it('never samples error events', () => {
    for (const name of ['png_export_state_persistence_failed', 'related_diagrams_lookup_failed', 'diagram_audience_registration_failed', 'macro_viewed']) {
      expect(decemberEmergencyFactor(name, DEC)).toBe(1)
    }
  })

  it('decides one backend emit: drop, or keep with the combined sample_rate', () => {
    expect(decideDecemberEmergencySample('macro_icon_requested', () => 0.05, DEC)).toEqual({ sample_rate: 0.1 })
    expect(decideDecemberEmergencySample('macro_icon_requested', () => 0.1, DEC)).toBeNull()
    expect(decideDecemberEmergencySample('macro_icon_requested', () => 0.99, NOV)).toEqual({})
    expect(decideDecemberEmergencySample('png_export_state_persistence_failed', () => 0.99, DEC)).toEqual({})
  })
})
