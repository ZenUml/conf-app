import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalStorageKey } from '@/utils/window'

const h = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEventBeforeUnload: h.track,
}))

import { maybeSendPageEditorOpened, PAGE_EDITOR_OPENED_STATE_KEY } from './pageEditorOpened'

const original = (forgeGlobal as any).forgeContext
const EDIT = 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555'
const VIEW = 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/555/Title'
const DAY = 24 * 60 * 60 * 1000
const NOVEMBER = Date.parse('2026-11-20T03:00:00Z')
const DECEMBER = Date.parse('2026-12-10T03:00:00Z')
const IN_COHORT = '712020:acct-11'
const OUT_OF_COHORT = '712020:acct-0'

function setContext(location: string, accountId: string | null = 'acct-1') {
  ;(forgeGlobal as any).forgeContext = { accountId: accountId ?? undefined, extension: { location } }
}
function readState() {
  return JSON.parse(localStorage.getItem(getLocalStorageKey(PAGE_EDITOR_OPENED_STATE_KEY)) ?? 'null')
}
function seed(accountId: string, cycleStart: string) {
  localStorage.setItem(
    getLocalStorageKey(PAGE_EDITOR_OPENED_STATE_KEY),
    JSON.stringify({ users: { [accountId]: { cycleStart } } }),
  )
}

describe('maybeSendPageEditorOpened', () => {
  beforeEach(() => {
    h.track.mockReset()
    h.track.mockResolvedValue(undefined)
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    setContext(EDIT)
    // Outside the December 2026 emergency window unless a test says otherwise.
    vi.spyOn(Date, 'now').mockReturnValue(NOVEMBER)
  })
  afterEach(() => {
    ;(forgeGlobal as any).forgeContext = original
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.clear()
  })

  it('sends once for a Lite edit-mode load with an account, with exactly the specified properties', async () => {
    await maybeSendPageEditorOpened()
    expect(h.track).toHaveBeenCalledTimes(1)
    const [name, props] = h.track.mock.calls[0]
    expect(name).toBe('page_editor_opened')
    expect(Object.keys(props).sort()).toEqual(['editor_cycle_start', 'feature_area', 'surface'])
    expect(props.feature_area).toBe('insert_hint')
    expect(props.surface).toBe('page_banner')
    expect(readState().users['acct-1'].cycleStart).toBe(props.editor_cycle_start)
    expect(Number.isFinite(Date.parse(props.editor_cycle_start))).toBe(true)
  })

  it('does not send in view mode', async () => {
    setContext(VIEW)
    await maybeSendPageEditorOpened()
    expect(h.track).not.toHaveBeenCalled()
  })

  it('does not send without an accountId', async () => {
    setContext(EDIT, null)
    await maybeSendPageEditorOpened()
    expect(h.track).not.toHaveBeenCalled()
  })

  it.each(['full', 'diagramly', 'asyncapi'])('does not send for %s', async (p) => {
    vi.stubEnv('PRODUCT_TYPE', p)
    await maybeSendPageEditorOpened()
    expect(h.track).not.toHaveBeenCalled()
  })

  it('does not send twice within 30 days for the same account and site', async () => {
    await maybeSendPageEditorOpened()
    await maybeSendPageEditorOpened()
    expect(h.track).toHaveBeenCalledTimes(1)
  })

  it('does not send at 29 days, sends again after 30 days with a new cycle start', async () => {
    seed('acct-1', new Date(Date.now() - 29 * DAY).toISOString())
    await maybeSendPageEditorOpened()
    expect(h.track).not.toHaveBeenCalled()

    const old = new Date(Date.now() - 31 * DAY).toISOString()
    seed('acct-1', old)
    await maybeSendPageEditorOpened()
    expect(h.track).toHaveBeenCalledTimes(1)
    expect(h.track.mock.calls[0][1].editor_cycle_start).not.toBe(old)
    expect(readState().users['acct-1'].cycleStart).toBe(h.track.mock.calls[0][1].editor_cycle_start)
  })

  it('sends for a different account on the same site and keeps the first account state', async () => {
    await maybeSendPageEditorOpened()
    setContext(EDIT, 'acct-2')
    await maybeSendPageEditorOpened()
    expect(h.track).toHaveBeenCalledTimes(2)
    expect(Object.keys(readState().users).sort()).toEqual(['acct-1', 'acct-2'])
  })

  it('does not send and does not throw when storage reads throw', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    await expect(maybeSendPageEditorOpened()).resolves.toBeUndefined()
    expect(h.track).not.toHaveBeenCalled()
  })

  it('does not send and does not throw when storage writes throw', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    await expect(maybeSendPageEditorOpened()).resolves.toBeUndefined()
    expect(h.track).not.toHaveBeenCalled()
  })

  it('treats a corrupt stored value as no state and sends', async () => {
    localStorage.setItem(getLocalStorageKey(PAGE_EDITOR_OPENED_STATE_KEY), '{not json')
    await maybeSendPageEditorOpened()
    expect(h.track).toHaveBeenCalledTimes(1)
  })

  it('does not throw when the send rejects', async () => {
    h.track.mockRejectedValue(new Error('boom'))
    await expect(maybeSendPageEditorOpened()).resolves.toBeUndefined()
  })

  it('returns within the deadline when the send never settles', async () => {
    vi.useFakeTimers({ now: NOVEMBER })
    h.track.mockReturnValue(new Promise(() => {}))
    let done = false
    const p = maybeSendPageEditorOpened().then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(1400)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await p
    expect(done).toBe(true)
  })

  describe('December 2026: the stable 10% user cohort (same helper as macro_viewed)', () => {
    beforeEach(() => vi.mocked(Date.now).mockReturnValue(DECEMBER))

    it('sends nothing for a user outside the cohort', async () => {
      setContext(EDIT, OUT_OF_COHORT)
      await maybeSendPageEditorOpened()
      expect(h.track).not.toHaveBeenCalled()
    })

    it('dedupes first: a user outside the cohort still claims the 30-day cycle', async () => {
      setContext(EDIT, OUT_OF_COHORT)
      await maybeSendPageEditorOpened()
      expect(h.track).not.toHaveBeenCalled()
      // After the window, the same cycle is still claimed: no catch-up send.
      vi.mocked(Date.now).mockReturnValue(Date.parse('2027-01-02T03:00:00Z'))
      await maybeSendPageEditorOpened()
      expect(h.track).not.toHaveBeenCalled()
      // A new cycle (30 days after the December claim) sends, unsampled.
      vi.mocked(Date.now).mockReturnValue(DECEMBER + 31 * DAY)
      await maybeSendPageEditorOpened()
      expect(h.track).toHaveBeenCalledTimes(1)
      expect(h.track.mock.calls[0][1]).not.toHaveProperty('sample_rate')
    })

    it('sends for a cohort user with sample_rate 0.1, and keeps the 30-day dedupe', async () => {
      setContext(EDIT, IN_COHORT)
      await maybeSendPageEditorOpened()
      await maybeSendPageEditorOpened()
      expect(h.track).toHaveBeenCalledTimes(1)
      expect(h.track.mock.calls[0][1]).toMatchObject({ sample_rate: 0.1 })
    })
  })
})
