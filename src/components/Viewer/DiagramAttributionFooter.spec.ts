import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiagramAttributionFooter from './DiagramAttributionFooter.vue'
import { registerDiagramImpactView } from '@/services/DiagramImpact'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { RemoteCallError } from '@/utils/remoteCallError'

const impact = { audienceCount: 0 }

vi.mock('@/utils/requestUtil', () => ({
  forgeRequest: vi.fn(async () => ({ displayName: 'Peng' })),
}))

vi.mock('@/services/DiagramImpact', () => ({
  getDiagramImpact: vi.fn(async () => ({
    audienceCount: impact.audienceCount,
    viewerRelation: 'viewer',
  })),
  registerDiagramImpactView: vi.fn(async () => ({ audienceCount: 1, result: 'new_unique' })),
}))

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}))

const { getGateTelemetry } = vi.hoisted(() => ({
  getGateTelemetry: vi.fn((): Record<string, unknown> => ({})),
}))
vi.mock('@/utils/renderGate/maybeGateViewerRender', () => ({ getGateTelemetry }))

// Stub IntersectionObserver: jsdom has none, and the component skips the
// observer entirely when `typeof IntersectionObserver === 'undefined'` (see
// the view-count tests below, which rely on exactly that skip). The dwell
// tests need a real callback to drive, so they install this stub themselves.
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  callback: (entries: Array<Pick<IntersectionObserverEntry, 'isIntersecting' | 'intersectionRect' | 'boundingClientRect'>>) => void
  observedElement: Element | null = null
  constructor(callback: FakeIntersectionObserver['callback']) {
    this.callback = callback
    FakeIntersectionObserver.instances.push(this)
  }
  observe(element: Element) { this.observedElement = element }
  unobserve() {}
  disconnect() {}
}

function dwellEntry(overrides: Partial<{ isIntersecting: boolean; intersectionHeight: number; boundingHeight: number }> = {}) {
  const { isIntersecting = true, intersectionHeight = 300, boundingHeight = 300 } = overrides
  return {
    isIntersecting,
    intersectionRect: { height: intersectionHeight } as DOMRectReadOnly,
    boundingClientRect: { height: boundingHeight } as DOMRectReadOnly,
  }
}

function mountFooter(props: Partial<{ ready: boolean; diagramHost: () => HTMLElement | null }> = {}) {
  return mount(DiagramAttributionFooter, {
    props: {
      attribution: { customContentId: 'content-1', createdByAccountId: 'account-1' },
      macroType: 'sequence',
      ready: false,
      ...props,
    },
  })
}

/** Mount ready, put the diagram in view and wait out the 3 s dwell, so qualify() runs. */
async function dwellOnDiagram() {
  const diagram = document.createElement('div')
  mountFooter({ ready: true, diagramHost: () => diagram })
  await flushPromises()
  const observer = FakeIntersectionObserver.instances[0]
  vi.useFakeTimers()
  observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
  await vi.advanceTimersByTimeAsync(3000)
}

async function renderFooter() {
  const wrapper = mount(DiagramAttributionFooter, {
    props: {
      attribution: { customContentId: 'content-1', createdByAccountId: 'account-1' },
      macroType: 'sequence',
      ready: false,
    },
  })
  await flushPromises()
  return wrapper
}

describe('DiagramAttributionFooter view count', () => {
  beforeEach(() => {
    getGateTelemetry.mockReturnValue({})
    impact.audienceCount = 0
  })

  it('hides the view metric when nobody else has viewed the diagram', async () => {
    const wrapper = await renderFooter()

    expect(wrapper.text()).toBe('Created by Peng')
  })

  it('shows one qualifying viewer as a neutral view count', async () => {
    impact.audienceCount = 1

    const wrapper = await renderFooter()

    expect(wrapper.text().replace(/\s+/g, ' ').trim()).toBe('Created by Peng · 1 view')
  })

  it('shows the exact plural view count', async () => {
    impact.audienceCount = 5

    const wrapper = await renderFooter()

    expect(wrapper.text().replace(/\s+/g, ' ').trim()).toBe('Created by Peng · 5 views')
  })
})

describe('DiagramAttributionFooter viewport dwell gate', () => {
  beforeEach(() => {
    // Reset here too: a mockReturnValue set by one test would otherwise carry
    // into the next and make an assertion pass for the wrong reason.
    getGateTelemetry.mockReturnValue({})
    FakeIntersectionObserver.instances = []
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    vi.mocked(registerDiagramImpactView).mockReset()
    vi.mocked(registerDiagramImpactView).mockResolvedValue({ audienceCount: 1, result: 'new_unique' })
    vi.mocked(trackAnalyticsEvent).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('observes the diagramHost element when the prop is given', async () => {
    const diagramEl = document.createElement('div')
    mountFooter({ diagramHost: () => diagramEl })
    await flushPromises()

    expect(FakeIntersectionObserver.instances).toHaveLength(1)
    expect(FakeIntersectionObserver.instances[0].observedElement).toBe(diagramEl)
  })

  it('falls back to observing the footer element when diagramHost is absent', async () => {
    const wrapper = mountFooter()
    await flushPromises()

    expect(FakeIntersectionObserver.instances).toHaveLength(1)
    expect(FakeIntersectionObserver.instances[0].observedElement).toBe(
      wrapper.find('[data-testid="diagram-attribution"]').element,
    )
  })

  it('does not register when ready flips true while the diagram is not intersecting (over-count regression)', async () => {
    // Against the old `refreshTimer(Boolean(root.value))` code this test FAILS:
    // root.value always exists once mounted, so the ready-watcher would arm the
    // 3s timer with no viewport check and registration would fire regardless
    // of `intersecting`.
    const wrapper = mountFooter({ ready: false })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    observer.callback([dwellEntry({ isIntersecting: false, intersectionHeight: 0, boundingHeight: 300 })])

    vi.useFakeTimers()
    await wrapper.setProps({ ready: true })
    await vi.advanceTimersByTimeAsync(3000)

    expect(registerDiagramImpactView).not.toHaveBeenCalled()
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('diagram_audience_registration_succeeded', expect.anything())
  })

  it('registers after a 3s dwell once intersecting and ready, tagging was_intersecting true', async () => {
    vi.mocked(registerDiagramImpactView).mockResolvedValue({ audienceCount: 3, viewerRelation: 'viewer' } as any)
    mountFooter({ ready: true })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(registerDiagramImpactView).toHaveBeenCalledWith('content-1')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_succeeded',
      expect.objectContaining({ was_intersecting: true }),
    )
  })

  it('clears the pending dwell timer when scrolling out of view before 3s elapses', async () => {
    mountFooter({ ready: true })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
    await vi.advanceTimersByTimeAsync(1500)
    observer.callback([dwellEntry({ isIntersecting: false, intersectionHeight: 0, boundingHeight: 300 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(registerDiagramImpactView).not.toHaveBeenCalled()
  })

  // `getCaptureNode()` returns `this.$refs.captureNode ?? null` and is null
  // while the load-failed panel is mounted, so the `?? root.value` fallback can
  // silently restore the 29px footer target the diagram target replaces. These
  // two cover the recovery and the reporting of that state.
  it('re-attaches to the diagram when the capture node appears only after ready flips', async () => {
    const diagram = document.createElement('div')
    let node: HTMLElement | null = null
    const wrapper = mountFooter({ ready: false, diagramHost: () => node })
    await flushPromises()

    expect(FakeIntersectionObserver.instances).toHaveLength(1)
    expect(FakeIntersectionObserver.instances[0].observedElement).not.toBe(diagram)

    node = diagram
    await wrapper.setProps({ ready: true })
    await flushPromises()

    expect(FakeIntersectionObserver.instances).toHaveLength(2)
    expect(FakeIntersectionObserver.instances[1].observedElement).toBe(diagram)
  })

  it('reports gate_target footer when the diagram node never becomes available', async () => {
    const wrapper = mountFooter({ ready: false, diagramHost: () => null })
    await flushPromises()
    await wrapper.setProps({ ready: true })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[FakeIntersectionObserver.instances.length - 1]
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 20, boundingHeight: 29 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_succeeded',
      expect.objectContaining({ gate_target: 'footer' }),
    )
  })

  it('reports gate_target diagram when the diagram node is available at mount', async () => {
    const diagram = document.createElement('div')
    mountFooter({ ready: true, diagramHost: () => diagram })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    expect(observer.observedElement).toBe(diagram)
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 3000 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_succeeded',
      expect.objectContaining({ gate_target: 'diagram' }),
    )
  })

  // The audience funnel reads 4,429 registrations against 41,844
  // `diagram_attribution_shown`. That 10.6% is uninterpretable while the shown
  // count mixes macros the reader saw with macros the render gate released
  // off screen, so both ends of the funnel carry the gate.
  it('stamps the render gate on diagram_attribution_shown, the funnel denominator', async () => {
    getGateTelemetry.mockReturnValue({ render_gate: 'background', visible_at_boot: false })
    mountFooter({ ready: true })
    await flushPromises()

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_attribution_shown',
      expect.objectContaining({ render_gate: 'background', visible_at_boot: false }),
    )
  })

  it('stamps the same render gate on the registration event, the numerator', async () => {
    getGateTelemetry.mockReturnValue({ render_gate: 'immediate', visible_at_boot: true })
    const diagram = document.createElement('div')
    mountFooter({ ready: true, diagramHost: () => diagram })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_succeeded',
      expect.objectContaining({ render_gate: 'immediate', visible_at_boot: true }),
    )
  })

  it('adds no gate keys when the gate never ran', async () => {
    getGateTelemetry.mockReturnValue({})
    mountFooter({ ready: true })
    await flushPromises()

    const call = vi.mocked(trackAnalyticsEvent).mock.calls
      .find(([name]) => name === 'diagram_attribution_shown')
    expect(call).toBeDefined()
    expect(getGateTelemetry).toHaveBeenCalled()
    expect(call![1]).not.toHaveProperty('render_gate')
    expect(call![1]).not.toHaveProperty('visible_at_boot')
  })

  // The backend answers 200 for a failed derived write, so the outcome rides
  // the body. Reporting it as a success would overstate registrations by
  // exactly the population that failed to register.
  it('reports a write_failed outcome as a failure even though the request returned 200', async () => {
    vi.mocked(registerDiagramImpactView).mockResolvedValue({ audienceCount: 3, result: 'write_failed' })
    const diagram = document.createElement('div')
    mountFooter({ ready: true, diagramHost: () => diagram })
    await flushPromises()

    const observer = FakeIntersectionObserver.instances[0]
    vi.useFakeTimers()
    observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
    await vi.advanceTimersByTimeAsync(3000)

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_failed',
      expect.objectContaining({ was_intersecting: true }),
    )
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith(
      'diagram_audience_registration_succeeded',
      expect.anything(),
    )
  })
  // #1129: the failed event carried no cause, so ~17 events a day could not be
  // told apart (a 403 for a missing user credential, a Confluence 404, a D1
  // write failure, a dropped connection). Each case now says which one.
  it('says the outcome was write_failed when the backend answered 200 without writing', async () => {
    vi.mocked(registerDiagramImpactView).mockResolvedValue({ audienceCount: 3, result: 'write_failed' })
    await dwellOnDiagram()

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_failed',
      expect.objectContaining({ error_code: 'write_failed' }),
    )
  })

  it.each([
    [403, { error: 'no_user_credential' }, 'no_user_credential'],
    [404, { error: 'content_unavailable' }, 'content_unavailable'],
    [500, { error: 'impact_unavailable' }, 'impact_unavailable'],
    [502, '<html>Bad gateway</html>', 'http_error'],
  ])('records the HTTP status %s and the backend code of a rejected request', async (status, body, code) => {
    vi.mocked(registerDiagramImpactView).mockRejectedValue(new RemoteCallError(status, body))
    await dwellOnDiagram()

    expect(trackAnalyticsEvent).toHaveBeenCalledWith(
      'diagram_audience_registration_failed',
      expect.objectContaining({ http_status: status, error_code: code }),
    )
  })

  // The Forge bridge rejects some responses (a reserved 401, a non-JSON gateway
  // body) before callRemote can attach a status. Those are not dropped
  // connections, so they must not be counted as `network` (#1505 review).
  it('records a status-less bridge rejection as bridge_error with its error name', async () => {
    vi.mocked(registerDiagramImpactView).mockRejectedValue(Object.assign(new Error('Invocation failed'), { name: 'ForgeAppError' }))
    await dwellOnDiagram()

    const call = vi.mocked(trackAnalyticsEvent).mock.calls
      .find(([name]) => name === 'diagram_audience_registration_failed')
    expect(call![1]).toMatchObject({ error_code: 'bridge_error', error_name: 'ForgeAppError' })
    expect(call![1]).not.toHaveProperty('http_status')
  })

  it('records a request that failed without an HTTP status as network, with no status', async () => {
    vi.mocked(registerDiagramImpactView).mockRejectedValue(new TypeError('Failed to fetch'))
    await dwellOnDiagram()

    const call = vi.mocked(trackAnalyticsEvent).mock.calls
      .find(([name]) => name === 'diagram_audience_registration_failed')
    expect(call![1]).toMatchObject({ error_code: 'network' })
    expect(call![1]).not.toHaveProperty('http_status')
  })

  // A TypeError thrown on the host side reaches the iframe rebuilt: same name, but not an
  // instance of this realm's TypeError. It is still a fetch that got no response.
  it('records a TypeError rebuilt by the Forge bridge as network, keeping its name', async () => {
    vi.mocked(registerDiagramImpactView).mockRejectedValue(Object.assign(new Error('Failed to fetch'), { name: 'TypeError' }))
    await dwellOnDiagram()

    const call = vi.mocked(trackAnalyticsEvent).mock.calls
      .find(([name]) => name === 'diagram_audience_registration_failed')
    expect(call![1]).toMatchObject({ error_code: 'network', error_name: 'TypeError' })
    expect(call![1]).not.toHaveProperty('http_status')
  })

  // A creator's own view answers 200 with excluded_contributor and writes no
  // audience row; without the backend result the succeeded event looked the
  // same as a counted registration.
  it.each(['new_unique', 'repeat', 'excluded_contributor'] as const)(
    'carries the backend result %s on the succeeded event',
    async (result) => {
      vi.mocked(registerDiagramImpactView).mockResolvedValue({ audienceCount: 3, result })
      const diagram = document.createElement('div')
      mountFooter({ ready: true, diagramHost: () => diagram })
      await flushPromises()

      const observer = FakeIntersectionObserver.instances[0]
      vi.useFakeTimers()
      observer.callback([dwellEntry({ isIntersecting: true, intersectionHeight: 300, boundingHeight: 300 })])
      await vi.advanceTimersByTimeAsync(3000)

      expect(trackAnalyticsEvent).toHaveBeenCalledWith(
        'diagram_audience_registration_succeeded',
        expect.objectContaining({ result }),
      )
    },
  )
})
