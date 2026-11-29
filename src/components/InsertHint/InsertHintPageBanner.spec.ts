import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'

const track = vi.hoisted(() => vi.fn())
const close = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: track }))
vi.mock('@forge/bridge', () => ({ view: { close } }))

import forgeGlobal from '@/model/globals/forgeGlobal'
import InsertHintPageBanner from './InsertHintPageBanner.vue'
import { isInsertHintPendingNow } from '@/utils/insertHint'

enableAutoUnmount(afterEach)

const original = (forgeGlobal as any).forgeContext

describe('InsertHintPageBanner', () => {
  beforeEach(() => {
    track.mockReset()
    close.mockReset()
    close.mockResolvedValue(undefined)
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

  function mountBanner() {
    return mount(InsertHintPageBanner, {
      global: { stubs: {} },
      attachTo: document.body,
    })
  }

  it('records the impression and tracks insert_hint_shown on mount', () => {
    mountBanner()
    expect(track).toHaveBeenCalledWith(
      'insert_hint_shown',
      expect.objectContaining({ feature_area: 'insert_hint', surface: 'page_banner', insert_hint_tab: 'mermaid', insert_hint_impression: 1 }),
    )
  })

  it('sends insert_hint_shown only on the first impression; dismiss carries the count', async () => {
    mountBanner().unmount()
    track.mockClear()
    const w = mountBanner()
    expect(track).not.toHaveBeenCalledWith('insert_hint_shown', expect.anything())
    await w.find('.ih-close').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_dismissed', expect.objectContaining({ insert_hint_impression: 2 }))
  })

  it('tracks user tab changes but not auto rotation', async () => {
    const w = mountBanner()
    track.mockClear()
    await w.findAll('[role="tab"]')[1].trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_tab_changed',
      expect.objectContaining({ insert_hint_tab: 'drawio', insert_hint_source: 'click' }),
    )
  })

  it('tracks Replay with the current tab', async () => {
    const w = mountBanner()
    await w.findAll('[role="tab"]')[2].trigger('click')
    track.mockClear()
    await w.find('.ih-replay').trigger('click')
    expect(track).toHaveBeenCalledWith('insert_hint_replayed', expect.objectContaining({ insert_hint_tab: 'swagger' }))
  })

  it('dismiss tracks visible_ms, marks dismissed and closes the frame', async () => {
    const w = mountBanner()
    track.mockClear()
    await w.find('.ih-close').trigger('click')
    expect(track).toHaveBeenCalledWith(
      'insert_hint_dismissed',
      expect.objectContaining({ insert_hint_tab: 'mermaid', insert_hint_visible_ms: expect.any(Number) }),
    )
    expect(close).toHaveBeenCalledOnce()
    expect(isInsertHintPendingNow()).toBe(false)
  })
})
