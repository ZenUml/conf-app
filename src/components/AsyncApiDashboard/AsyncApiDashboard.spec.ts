import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AsyncApiDashboard from './AsyncApiDashboard.vue'
import { savedClosePayload } from '@/utils/editorClosePayload'

const h = vi.hoisted(() => ({
  openModal: vi.fn(),
  searchCustomContent: vi.fn(),
}))

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      searchCustomContent: h.searchCustomContent,
      initializeContext: vi.fn().mockResolvedValue(undefined),
      getCurrentSpace: vi.fn().mockResolvedValue(undefined),
    },
  },
}))
vi.mock('@/model/globals/forgeGlobal', () => ({
  openModal: h.openModal,
  openUrl: vi.fn(),
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))

const NOTICE = 'Your document has been saved.'

// F01 (ADR-0013 P1): the "saved" notice follows a completed save only. Cancel,
// the modal X and a failed save close the editor with no payload.
describe('AsyncApiDashboard — saved notice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.searchCustomContent.mockResolvedValue([])
    h.openModal.mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  async function closeCreatedEditor(payload: unknown) {
    const wrapper = mount(AsyncApiDashboard)
    await flushPromises()
    await wrapper.get('.create-split-main').trigger('click')
    await wrapper.findAll('.create-menu-item')[0].trigger('click')
    await flushPromises()
    const options = h.openModal.mock.calls.at(-1)?.[0]
    expect(options?.context?.macroMode).toBe('editor')
    await options.onClose(payload)
    await flushPromises()
    return wrapper
  }

  it.each([
    ['Cancel or the modal X (no payload)', undefined],
    ['a close with an unrelated payload', { action: 'edit' }],
  ])('shows no saved notice after %s', async (_name, payload) => {
    const wrapper = await closeCreatedEditor(payload)
    expect(wrapper.text()).not.toContain(NOTICE)
    expect(h.searchCustomContent.mock.calls.length).toBeGreaterThanOrEqual(2) // the list still refreshes
    wrapper.unmount()
  })

  it.each([
    ['the editor saved payload', savedClosePayload('123')],
    ['a view.submit config with the saved id', { config: { customContentId: '123' } }],
  ])('shows the saved notice after %s', async (_name, payload) => {
    const wrapper = await closeCreatedEditor(payload)
    expect(wrapper.text()).toContain(NOTICE)
    wrapper.unmount()
  })
})
