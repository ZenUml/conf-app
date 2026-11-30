import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const track = vi.hoisted(() => vi.fn())
const close = vi.hoisted(() => vi.fn())
const startReplay = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: track, startClarityReplayFor: startReplay }))
vi.mock('@forge/bridge', () => ({ view: { close } }))
const eligibility = vi.hoisted(() => vi.fn())
vi.mock('@/utils/insertHintEligibility', () => ({ resolveInsertHintEligibility: eligibility }))

import forgeGlobal from '@/model/globals/forgeGlobal'
import InsertHintPageBanner from './InsertHintPageBanner.vue'
import { isInsertHintPendingNow } from '@/utils/insertHint'

enableAutoUnmount(afterEach)

const original = (forgeGlobal as any).forgeContext

describe('InsertHintPageBanner', () => {
  beforeEach(() => {
    track.mockReset()
    startReplay.mockReset()
    close.mockReset()
    close.mockResolvedValue(undefined)
    eligibility.mockReset()
    eligibility.mockResolvedValue({ status: 'eligible', audience: 'never_creator' })
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    ;(forgeGlobal as any).forgeContext = {
      accountId: 'acct-1',
      extension: { location: 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555' },
    }
  })
  afterEach(() => {
    ;(forgeGlobal as any).forgeContext = original
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  async function mountBanner() {
    const w = mount(InsertHintPageBanner, {
      global: { stubs: {} },
      attachTo: document.body,
    })
    await flushPromises()
    return w
  }

  it('records the impression and tracks insert_hint_shown once eligible', async () => {
    await mountBanner()
    expect(track).toHaveBeenCalledWith(
      'insert_hint_shown',
      expect.objectContaining({ feature_area: 'insert_hint', surface: 'page_banner', insert_hint_tab: 'mermaid', insert_hint_impression: 1 }),
    )
  })

  it('asks for a Clarity recording of the banner on every shown impression', async () => {
    (await mountBanner()).unmount()
    await mountBanner()
    expect(startReplay).toHaveBeenCalledTimes(2)
    expect(startReplay).toHaveBeenCalledWith('insert_hint')
  })

  it('asks for no recording when the banner is not shown', async () => {
    eligibility.mockResolvedValue({ status: 'active-creator' })
    await mountBanner()
    expect(startReplay).not.toHaveBeenCalled()
  })

  it('sends insert_hint_shown only on the first impression; dismiss carries the count', async () => {
    (await mountBanner()).unmount()
    track.mockClear()
    const w = await mountBanner()
    expect(track).not.toHaveBeenCalledWith('insert_hint_shown', expect.anything())
    await w.find('.ih-close').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_dismissed', expect.objectContaining({ insert_hint_impression: 2 }))
  })

  it('tracks user tab changes but not auto rotation', async () => {
    const w = await mountBanner()
    track.mockClear()
    await w.findAll('[role="tab"]')[1].trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_tab_changed',
      expect.objectContaining({ insert_hint_tab: 'drawio', insert_hint_source: 'click' }),
    )
  })

  it('tracks Replay with the current tab', async () => {
    const w = await mountBanner()
    await w.findAll('[role="tab"]')[2].trigger('click')
    track.mockClear()
    await w.find('.ih-replay').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_replayed', expect.objectContaining({ insert_hint_tab: 'swagger' }))
  })

  it('dismiss tracks visible_ms, marks dismissed and closes the frame', async () => {
    const w = await mountBanner()
    track.mockClear()
    await w.find('.ih-close').trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_dismissed',
      expect.objectContaining({ insert_hint_tab: 'mermaid', insert_hint_visible_ms: expect.any(Number) }),
    )
    expect(close).toHaveBeenCalledOnce()
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('keeps the frame empty while the eligibility check runs', async () => {
    let resolve!: (v: unknown) => void
    eligibility.mockReturnValue(new Promise((r) => { resolve = r }))
    const w = mount(InsertHintPageBanner, { attachTo: document.body })
    await flushPromises()
    expect(w.find('.ih-banner').exists()).toBe(false)
    expect(track).not.toHaveBeenCalled()
    resolve({ status: 'eligible', audience: 'never_creator' })
    await flushPromises()
    expect(w.find('.ih-banner').exists()).toBe(true)
  })

  it.each(['flag-off', 'active-creator', 'unknown'])('%s: shows nothing, counts no view, closes the frame', async (status) => {
    eligibility.mockResolvedValue({ status })
    const w = await mountBanner()
    expect(w.find('.ih-banner').exists()).toBe(false)
    expect(track).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    if (status !== 'active-creator') expect(isInsertHintPendingNow()).toBe(true)
  })

  it.each(['never_creator', 'lapsed_creator'] as const)('%s: insert_hint_audience is on all four events', async (audience) => {
    eligibility.mockResolvedValue({ status: 'eligible', audience })
    const w = await mountBanner()
    await w.findAll('[role="tab"]')[1].trigger('click')
    await w.find('.ih-replay').trigger('click')
    await w.find('.ih-close').trigger('click')
    const names = track.mock.calls.map((c) => c[0])
    expect(names).toEqual(['insert_hint_shown', 'insert_hint_tab_changed', 'insert_hint_replayed', 'insert_hint_dismissed'])
    for (const call of track.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ insert_hint_audience: audience }))
    }
  })

  it('sends insert_hint_shown again in a new 30-day cycle', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
      ;(await mountBanner()).unmount()
      vi.setSystemTime(new Date('2027-01-05T00:00:00.000Z'))
      track.mockClear()
      await mountBanner()
      expect(track).toHaveBeenCalledWith('insert_hint_shown', expect.objectContaining({ insert_hint_impression: 1 }))
    } finally {
      vi.useRealTimers()
    }
  })
})
