import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import AsyncApiMacroViewer from './AsyncApiMacroViewer.vue'
import store from '@/model/store2'
import EventBus from '@/EventBus'
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram'
import { loadAuthorNames } from '@/services/authorNames'
import { registerDiagramImpactView } from '@/services/DiagramImpact'

// Like the real one, it draws nothing until the spec is parsed.
vi.mock('@asyncapi/react-component', () => ({
  default: () => {
    const [parsed, setParsed] = React.useState(false)
    React.useEffect(() => { const timer = setTimeout(() => setParsed(true), 100); return () => clearTimeout(timer) }, [])
    return parsed ? React.createElement('div', null, 'Orders API') : null
  },
}))
vi.mock('@/services/authorNames', () => ({
  // A new tab: no name is known yet.
  rememberedAuthorNames: vi.fn(() => ({})),
  loadAuthorNames: vi.fn(async () => ({ sam: 'Sam Rivera' })),
}))
vi.mock('@/services/DiagramImpact', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/DiagramImpact')>(),
  getDiagramImpact: vi.fn(async () => ({ audienceCount: 0 })),
  registerDiagramImpactView: vi.fn(),
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackAnalyticsEventBeforeUnload: vi.fn(async () => {}),
}))

let resized: Array<() => void> = []
let top = 0

describe('AsyncApiMacroViewer author row', () => {
  beforeEach(() => {
    resized = []
    top = 0
    vi.mocked(loadAuthorNames).mockClear()
    vi.mocked(registerDiagramImpactView).mockClear()
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { run(0); return 1 })
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized.push(callback) }
      observe() {} unobserve() {} disconnect() {}
    })
    // jsdom has no layout: an element is as tall as whether it has text.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const height = this.textContent?.trim() ? 100 : 0
      return { width: 600, height, top, bottom: top + height, left: 0, right: 600, x: 0, y: top } as DOMRect
    })
  })
  afterEach(() => {
    store.commit('setDiagramAttribution', null)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  function open(code: string) {
    const doc = { ...NULL_DIAGRAM, id: '7', diagramType: DiagramType.AsyncApi, code }
    store.state.viewerLoadState = null
    store.commit('setDiagramAttribution', {
      customContentId: '7', createdByAccountId: 'sam', lastUpdatedByAccountId: 'sam', createdAt: '2026-12-10T12:08:00',
    })
    return mount(AsyncApiMacroViewer, { props: { doc }, attachTo: document.body, global: { plugins: [store], stubs: { VersionActions: true } } })
  }
  async function layout() {
    await flushPromises()
    resized.forEach(run => run())
    await flushPromises()
  }
  const row = (wrapper: ReturnType<typeof open>) => wrapper.find('[data-testid=attribution-full]')

  it.each([
    ['a spec', 'asyncapi: 2.6.0'],
    ['a spec that cannot be read', 'asyncapi: [2.6.0'],
  ])('names the creator under %s in a new tab', async (_, code) => {
    const wrapper = open(code)
    await vi.waitFor(async () => {
      await layout()
      expect(row(wrapper).exists() && row(wrapper).text()).toContain('Created by Sam Rivera')
    })
    expect(loadAuthorNames).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('asks for no name before the spec is drawn', async () => {
    const wrapper = open('asyncapi: 2.6.0')
    await layout()
    expect(wrapper.text()).not.toContain('Orders API')
    expect(loadAuthorNames).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('asks for no name while the spec is below the screen', async () => {
    top = 5000
    const wrapper = open('asyncapi: 2.6.0')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Orders API'))
    await layout()
    expect(loadAuthorNames).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  // A ready receipt sends fullscreen_view_ready and starts a Fullscreen grant; a
  // 'ready' load state registers a view. AsyncAPI does neither today.
  it('starts nothing else that waits for a diagram', async () => {
    const receipt = vi.fn()
    EventBus.$on('viewerContentReady', receipt)
    const wrapper = open('asyncapi: 2.6.0')
    await vi.waitFor(() => expect(wrapper.text()).toContain('Orders API'))
    await layout()
    expect(receipt).not.toHaveBeenCalled()
    expect(store.state.viewerLoadState).toBeNull()
    expect(registerDiagramImpactView).not.toHaveBeenCalled()
    EventBus.$off('viewerContentReady', receipt)
    wrapper.unmount()
  })
})
