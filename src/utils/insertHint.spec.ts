import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalState } from '@/utils/window'
import {
  INSERT_HINT_MAX_IMPRESSIONS,
  INSERT_HINT_STATE_KEY,
  isInsertHintPendingNow,
  markInsertHintCreator,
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

  it('stops for good once the account is known to have created a diagram', () => {
    markInsertHintCreator()
    expect(isInsertHintPendingNow()).toBe(false)
    expect(isInsertHintPendingNow('acct-2')).toBe(true)
    const state = getLocalState(INSERT_HINT_STATE_KEY, null)
    expect(state.users['acct-1'].creator).toBe(true)
  })
})
