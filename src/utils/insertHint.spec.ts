import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalState, setLocalState } from '@/utils/window'
import {
  INSERT_HINT_MAX_IMPRESSIONS,
  INSERT_HINT_STATE_KEY,
  isInsertHintPendingNow,
  INSERT_HINT_CYCLE_DAYS,
  markInsertHintActiveUntil,
  markInsertHintDismissed,
  recordInsertHintImpression,
} from './insertHint'

const original = (forgeGlobal as any).forgeContext
const EDIT = 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555'
const VIEW = 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/555/Title'

function setContext(location: string, accountId: string | null = 'acct-1') {
  ;(forgeGlobal as any).forgeContext = { accountId: accountId ?? undefined, extension: { location } }
}

describe('insertHint gating', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    setContext(EDIT)
  })
  afterEach(() => {
    ;(forgeGlobal as any).forgeContext = original
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  it('is pending in the editor for a fresh account', () => {
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it.each(['lite', 'full', 'diagramly'])('allows %s', (p) => {
    vi.stubEnv('PRODUCT_TYPE', p)
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it('never shows in the asyncapi variant', () => {
    vi.stubEnv('PRODUCT_TYPE', 'asyncapi')
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('never shows in view mode', () => {
    setContext(VIEW)
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('also accepts the legacy /edit/ location', () => {
    setContext('https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit/555')
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it('needs a known account', () => {
    setContext(EDIT, null)
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('stops after three impressions', () => {
    for (let i = 1; i <= INSERT_HINT_MAX_IMPRESSIONS; i += 1) {
      expect(isInsertHintPendingNow()).toBe(true)
      expect(recordInsertHintImpression()).toBe(i)
    }
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('stops once dismissed, and keeps the count', () => {
    recordInsertHintImpression()
    markInsertHintDismissed()
    expect(isInsertHintPendingNow()).toBe(false)
    const state = getLocalState(INSERT_HINT_STATE_KEY, null)
    expect(state.users['acct-1'].impressions).toBe(1)
    expect(typeof state.users['acct-1'].dismissedAt).toBe('string')
  })

  it('keeps accounts apart', () => {
    markInsertHintDismissed('acct-1')
    expect(isInsertHintPendingNow('acct-1')).toBe(false)
    expect(isInsertHintPendingNow('acct-2')).toBe(true)
  })

  describe('30-day cycle', () => {
    const NOW = new Date('2026-12-15T00:00:00.000Z')
    const DAY = 24 * 60 * 60 * 1000
    const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
    const seed = (user: Record<string, unknown>) =>
      setLocalState(INSERT_HINT_STATE_KEY, { users: { 'acct-1': user } })

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('uses a 30-day cycle', () => {
      expect(INSERT_HINT_CYCLE_DAYS).toBe(30)
    })

    it('a 31-day-old cycle resets the impressions', () => {
      seed({ impressions: 3, cycleStart: ago(31) })
      expect(isInsertHintPendingNow()).toBe(true)
      expect(recordInsertHintImpression()).toBe(1)
      const user = getLocalState(INSERT_HINT_STATE_KEY, null).users['acct-1']
      expect(user.impressions).toBe(1)
      expect(user.cycleStart).toBe(NOW.toISOString())
    })

    it('a 29-day-old cycle with 3 impressions still hides the banner', () => {
      seed({ impressions: 3, cycleStart: ago(29) })
      expect(isInsertHintPendingNow()).toBe(false)
    })

    it('the first impression starts the cycle', () => {
      recordInsertHintImpression()
      expect(getLocalState(INSERT_HINT_STATE_KEY, null).users['acct-1'].cycleStart).toBe(NOW.toISOString())
    })

    it('a dismissal 29 days ago hides the banner', () => {
      seed({ impressions: 1, cycleStart: ago(29), dismissedAt: ago(29) })
      expect(isInsertHintPendingNow()).toBe(false)
    })

    it('a dismissal 31 days ago shows it again, with a fresh count', () => {
      seed({ impressions: 1, cycleStart: ago(31), dismissedAt: ago(31) })
      expect(isInsertHintPendingNow()).toBe(true)
      expect(recordInsertHintImpression()).toBe(1)
      expect(getLocalState(INSERT_HINT_STATE_KEY, null).users['acct-1'].dismissedAt).toBeUndefined()
    })

    it('a legacy creator flag without a date is ignored, so the search runs again', () => {
      seed({ impressions: 0, creator: true })
      expect(isInsertHintPendingNow()).toBe(true)
    })

    it('activeUntil in the future skips the search (banner not pending)', () => {
      markInsertHintActiveUntil(NOW.getTime() + 5 * DAY)
      expect(isInsertHintPendingNow()).toBe(false)
      expect(getLocalState(INSERT_HINT_STATE_KEY, null).users['acct-1'].activeUntil).toBe(
        new Date(NOW.getTime() + 5 * DAY).toISOString(),
      )
    })

    it('activeUntil in the past no longer blocks', () => {
      seed({ impressions: 0, activeUntil: ago(1) })
      expect(isInsertHintPendingNow()).toBe(true)
    })

    it('keeps accounts apart for activeUntil', () => {
      markInsertHintActiveUntil(NOW.getTime() + DAY)
      expect(isInsertHintPendingNow('acct-2')).toBe(true)
    })
  })
})
