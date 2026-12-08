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
    eligibility.mockResolvedValue({ status: 'eligible', audience: 'never_creator', rollout: 'site_rule' })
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
      expect.objectContaining({ feature_area: 'insert_hint', surface: 'page_banner', insert_hint_tab: 'mermaid', insert_hint_impression: 1, insert_hint_design: 'strip' }),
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
    await w.find('[aria-label="Dismiss"]').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_dismissed', expect.objectContaining({ insert_hint_impression: 2 }))
  })

  const link = (w: Awaited<ReturnType<typeof mountBanner>>, name: string) =>
    w.findAll('[data-testid="insert-hint-strip-link"]').find((l) => l.text() === name)!
  const toggle = (w: Awaited<ReturnType<typeof mountBanner>>) => w.find('[data-testid="insert-hint-strip-toggle"]')

  it('mounts the strip, not the full banner, until Show me', async () => {
    const w = await mountBanner()
    expect(w.find('[data-testid="insert-hint-strip"]').exists()).toBe(true)
    expect(w.find('.ih-banner').exists()).toBe(false)
  })

  it('a word link tracks insert_hint_tab_changed with the strip design', async () => {
    const w = await mountBanner()
    track.mockClear()
    await link(w, 'draw.io').trigger('click')
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(
      'insert_hint_tab_changed',
      expect.objectContaining({ insert_hint_tab: 'drawio', insert_hint_source: 'click', insert_hint_design: 'strip' }),
    )
  })

  it('Show me tracks insert_hint_expanded once per click with the current tab; Hide tracks nothing', async () => {
    const w = await mountBanner()
    await link(w, 'Swagger').trigger('click')
    track.mockClear()
    await toggle(w).trigger('click')
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(
      'insert_hint_expanded',
      expect.objectContaining({
        feature_area: 'insert_hint', surface: 'page_banner', insert_hint_tab: 'swagger',
        insert_hint_design: 'strip', insert_hint_audience: 'never_creator',
      }),
    )
    expect(w.find('.ih-banner').exists()).toBe(true)
    track.mockClear()
    await toggle(w).trigger('click')
    expect(track).not.toHaveBeenCalled()
    await toggle(w).trigger('click')
    expect(track).toHaveBeenCalledTimes(1)
    expect(track.mock.calls[0][0]).toBe('insert_hint_expanded')
  })

  it('expanding does not count a second impression or recording', async () => {
    const w = await mountBanner()
    track.mockClear()
    startReplay.mockClear()
    await toggle(w).trigger('click')
    expect(startReplay).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalledWith('insert_hint_shown', expect.anything())
  })

  it('tracks user tab changes in the expanded view but not auto rotation', async () => {
    const w = await mountBanner()
    await toggle(w).trigger('click')
    track.mockClear()
    await w.findAll('[role="tab"]')[1].trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_tab_changed',
      expect.objectContaining({ insert_hint_tab: 'drawio', insert_hint_source: 'click', insert_hint_design: 'strip' }),
    )
  })

  it('tracks Replay with the current tab', async () => {
    const w = await mountBanner()
    await toggle(w).trigger('click')
    await w.findAll('[role="tab"]')[2].trigger('click')
    track.mockClear()
    await w.find('.ih-replay').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_replayed', expect.objectContaining({ insert_hint_tab: 'swagger', insert_hint_design: 'strip' }))
  })

  it('dismiss tracks visible_ms, marks dismissed and closes the frame', async () => {
    const w = await mountBanner()
    track.mockClear()
    await w.find('[aria-label="Dismiss"]').trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_dismissed',
      expect.objectContaining({ insert_hint_tab: 'mermaid', insert_hint_visible_ms: expect.any(Number), insert_hint_design: 'strip' }),
    )
    expect(close).toHaveBeenCalledOnce()
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('keeps the frame empty while the eligibility check runs', async () => {
    let resolve!: (v: unknown) => void
    eligibility.mockReturnValue(new Promise((r) => { resolve = r }))
    const w = mount(InsertHintPageBanner, { attachTo: document.body })
    await flushPromises()
    expect(w.find('[data-testid="insert-hint-strip"]').exists()).toBe(false)
    expect(track).not.toHaveBeenCalled()
    resolve({ status: 'eligible', audience: 'never_creator', rollout: 'site_rule' })
    await flushPromises()
    expect(w.find('[data-testid="insert-hint-strip"]').exists()).toBe(true)
  })

  it.each(['flag-off', 'active-creator', 'unknown'])('%s: shows nothing, counts no view, closes the frame', async (status) => {
    eligibility.mockResolvedValue({ status })
    const w = await mountBanner()
    expect(w.find('[data-testid="insert-hint-strip"]').exists()).toBe(false)
    expect(track).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    if (status !== 'active-creator') expect(isInsertHintPendingNow()).toBe(true)
  })

  it.each(['site_rule', 'new_install'] as const)('%s: insert_hint_rollout is on all five events', async (rollout) => {
    eligibility.mockResolvedValue({ status: 'eligible', audience: 'never_creator', rollout })
    const w = await mountBanner()
    await link(w, 'draw.io').trigger('click')
    await toggle(w).trigger('click')
    await w.find('.ih-replay').trigger('click')
    await w.find('[aria-label="Dismiss"]').trigger('click')
    expect(track.mock.calls).toHaveLength(5)
    for (const call of track.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ insert_hint_rollout: rollout }))
    }
  })

  it.each(['never_creator', 'lapsed_creator'] as const)('%s: insert_hint_audience and insert_hint_design are on all five events', async (audience) => {
    eligibility.mockResolvedValue({ status: 'eligible', audience })
    const w = await mountBanner()
    await link(w, 'draw.io').trigger('click')
    await toggle(w).trigger('click')
    await w.find('.ih-replay').trigger('click')
    await w.find('[aria-label="Dismiss"]').trigger('click')
    const names = track.mock.calls.map((c) => c[0])
    expect(names).toEqual(['insert_hint_shown', 'insert_hint_tab_changed', 'insert_hint_expanded', 'insert_hint_replayed', 'insert_hint_dismissed'])
    for (const call of track.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ insert_hint_audience: audience, insert_hint_design: 'strip' }))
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
