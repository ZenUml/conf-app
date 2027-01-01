import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DiagramAttributionFooter from './DiagramAttributionFooter.vue'
import { registerDiagramImpactView } from '@/services/DiagramImpact'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { RemoteCallError } from '@/utils/remoteCallError'
import type { DiagramAttribution } from '@/model/DiagramAttribution'
import { loadAuthorNames, rememberedAuthorNames } from '@/services/authorNames'

const impact = { audienceCount: 0 }

const { listVersions } = vi.hoisted(() => ({ listVersions: vi.fn() }))
vi.mock('@/utils/versionHistory', () => ({ versionHistory: () => ({ list: listVersions }) }))

vi.mock('@/services/authorNames', () => ({
  rememberedAuthorNames: vi.fn(() => ({})),
  loadAuthorNames: vi.fn(async () => NAMES),
}))
const NAMES: Record<string, string> = {
  'account-1': 'Peng', sam: 'Sam Rivera', maya: 'Maya Chen (Deactivated)', alex: 'Alex Morgan', gone: '', former: 'Former user',
}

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
      drawn: true,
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

const DAY_1 = '2026-12-10T12:08:00'
const DAY_2 = '2026-12-12T12:24:00'
const one: DiagramAttribution = { customContentId: 'content-1', createdByAccountId: 'sam', lastUpdatedByAccountId: 'sam', createdAt: DAY_1 }
const two: DiagramAttribution = { ...one, lastUpdatedByAccountId: 'maya', updatedAt: DAY_2 }
const save = (number: number, authorId: string, createdAt = DAY_1) => ({ number, authorId, createdAt })

async function render(attribution: DiagramAttribution = one, props: object = {}) {
  const wrapper = mount(DiagramAttributionFooter, {
    props: { attribution, macroType: 'sequence', ready: false, drawn: true, ...props },
    attachTo: document.body,
  })
  await flushPromises()
  const text = (id: string) => {
    const found = wrapper.find(`[data-testid=${id}]`)
    return found.exists() ? found.text().replace(/\s+/g, ' ').trim() : undefined
  }
  return {
    wrapper,
    full: () => text('attribution-full'),
    short: () => text('attribution-short'),
    views: () => text('attribution-views'),
    circles: () => wrapper.findAll('[data-testid=attribution-people] > *').map(circle => circle.text()),
  }
}

describe('DiagramAttributionFooter line', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-23T12:00:00'))
    getGateTelemetry.mockReturnValue({})
    impact.audienceCount = 0
    vi.mocked(loadAuthorNames).mockReset().mockResolvedValue(NAMES)
    vi.mocked(rememberedAuthorNames).mockReset().mockReturnValue({})
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it.each<[string, DiagramAttribution, string, string, string[]]>([
    ['one author', one, 'Created by Sam Rivera, Dec 10, 2026', 'Created by Sam Rivera, Dec 10', ['SR']],
    ['a later editor', two, 'Created by Sam Rivera · Last updated by Maya Chen (Deactivated), Dec 12, 2026',
      'Updated by Maya Chen (Deactivated), Dec 12', ['SR', 'MC']],
    ['only the creator edited later', { ...one, updatedAt: DAY_2 },
      'Created by Sam Rivera · Last updated Dec 12, 2026', 'Updated by Sam Rivera, Dec 12', ['SR']],
    ['a deleted creator', { ...two, createdByAccountId: 'former' },
      'Created by Former user · Last updated by Maya Chen (Deactivated), Dec 12, 2026', 'Updated by Maya Chen (Deactivated), Dec 12', ['?', 'MC']],
    ['no profile for the creator', { ...two, createdByAccountId: 'gone' },
      'Created Dec 10, 2026 · Last updated by Maya Chen (Deactivated), Dec 12, 2026', 'Updated by Maya Chen (Deactivated), Dec 12', ['?', 'MC']],
    ['an entry cached before dates were kept', { customContentId: 'content-1', createdByAccountId: 'sam', lastUpdatedByAccountId: 'alex' },
      'Created by Sam Rivera · Last updated by Alex Morgan', 'Updated by Alex Morgan', ['SR', 'AM']],
    ['nothing known', { customContentId: 'content-1' }, '', '', []],
    ['an earlier year', { ...one, createdAt: '2021-03-04T12:00:00' },
      'Created by Sam Rivera, Mar 4, 2021', 'Created by Sam Rivera, Mar 4, 2021', ['SR']],
  ])('%s', async (_, attribution, full, short, circles) => {
    const line = await render(attribution)
    expect(line.full()).toBe(full)
    expect(line.short()).toBe(short)
    expect(line.circles()).toEqual(circles)
  })

  it.each([[0, undefined], [1, '1 view'], [5, '5 views']])('shows %s viewers as %s', async (count, label) => {
    impact.audienceCount = count
    expect((await render()).views()).toBe(label)
  })

  it('shows only the dates when names cannot be read', async () => {
    vi.mocked(loadAuthorNames).mockResolvedValue({})
    const line = await render(two)
    expect(line.full()).toBe('Created Dec 10, 2026 · Last updated Dec 12, 2026')
    expect(line.short()).toBe('Updated Dec 12')
    expect(line.circles()).toEqual([])
    expect(line.wrapper.find('button').exists()).toBe(false)
  })

  it('waits for the drawn diagram, keeping an empty row, then asks once for everyone', async () => {
    const line = await render(two, { drawn: false })
    expect(line.wrapper.find('[data-testid=diagram-attribution]').exists()).toBe(true)
    expect(line.full()).toBeUndefined()
    expect(loadAuthorNames).not.toHaveBeenCalled()
    await line.wrapper.setProps({ drawn: true })
    await flushPromises()
    expect(line.full()).toContain('Sam Rivera')
    expect(vi.mocked(loadAuthorNames).mock.calls).toEqual([[['sam', 'maya']]])
  })

  it('shows names already read in this tab without waiting', async () => {
    vi.mocked(rememberedAuthorNames).mockReturnValue(NAMES)
    expect((await render(two, { drawn: false })).full()).toContain('Sam Rivera')
    expect(loadAuthorNames).not.toHaveBeenCalled()
  })

  it('falls back to the dates when the lookup does not answer, and still takes a late name', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00') })
    let answer!: (names: Record<string, string>) => void
    vi.mocked(loadAuthorNames).mockReturnValue(new Promise(resolve => { answer = resolve }))
    const wrapper = mount(DiagramAttributionFooter, { props: { attribution: one, macroType: 'sequence', ready: false, drawn: true } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.find('[data-testid=attribution-full]').text()).toBe('Created Dec 10, 2026')
    answer(NAMES)
    await vi.advanceTimersByTimeAsync(0)
    expect(wrapper.find('[data-testid=attribution-full]').text()).toContain('Sam Rivera')
  })

  it('looks up a new editor when the diagram is refreshed in place', async () => {
    const line = await render(one)
    await line.wrapper.setProps({ attribution: two })
    await flushPromises()
    expect(line.full()).toContain('Last updated by Maya Chen')
  })

  it('keeps names out of attributes, which session replay does not mask', async () => {
    const line = await render(two)
    await line.wrapper.find('button').trigger('click')
    const values = Array.from(line.wrapper.element.querySelectorAll('*')).flatMap(el => Array.from(el.attributes, a => a.value))
    expect(values.join(' ')).not.toMatch(/Sam|Maya/)
  })
})

describe('DiagramAttributionFooter list', () => {
  beforeEach(() => {
    vi.mocked(loadAuthorNames).mockReset().mockResolvedValue(NAMES)
    vi.mocked(rememberedAuthorNames).mockReset().mockReturnValue({})
    listVersions.mockReset().mockResolvedValue({ versions: [save(1, 'sam'), save(2, 'maya', DAY_2)] })
  })
  afterEach(() => { document.body.innerHTML = '' })
  const note = (wrapper: Awaited<ReturnType<typeof render>>['wrapper']) => {
    const found = wrapper.find('[data-testid=attribution-note]')
    return found.exists() ? found.text() : ''
  }
  const creatorAndLatest = [
    'SR Sam Rivera Created Dec 10, 2026, 12:08 PM',
    'MC Maya Chen (Deactivated) Last edited Dec 12, 2026, 12:24 PM',
  ]
  const list = '[data-testid=attribution-list]'
  const rows = (wrapper: Awaited<ReturnType<typeof render>>['wrapper']) =>
    wrapper.findAll(`${list} li`).map(row => row.text().replace(/\s+/g, ' '))

  it('reads who else edited only when the list is opened, and then shows everyone', async () => {
    listVersions.mockResolvedValue({ versions: [
      save(8, 'maya', DAY_2), save(7, 'sam', DAY_2), save(6, 'maya'), save(5, 'maya'), save(4, 'sam'), save(3, 'gone'), save(2, 'alex'), save(1, 'sam'),
    ] })
    const { wrapper, circles, full } = await render(two)
    expect(listVersions).not.toHaveBeenCalled()
    const before = full()
    // Nothing in the closed line says how many people edited.
    expect(before).toBe('Created by Sam Rivera · Last updated by Maya Chen (Deactivated), Dec 12, 2026')
    expect(wrapper.find('button').attributes('title')).toBe('See everyone who edited this diagram')

    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('button').attributes('aria-expanded')).toBe('true')
    await vi.waitFor(() => expect(rows(wrapper)).toEqual([
      'SR Sam Rivera Created Dec 10, 2026, 12:08 PMEdited 2 times · last Dec 12, 2026, 12:24 PM',
      'MC Maya Chen (Deactivated) Edited 3 times · last Dec 12, 2026, 12:24 PM',
      '? Unknown author Edited once · Dec 10, 2026, 12:08 PM',
      'AM Alex Morgan Edited once · Dec 10, 2026, 12:08 PM',
    ]))
    expect(note(wrapper)).toBe('')
    expect(circles()).toEqual(['SR', 'MC', '?', '+1'])
    expect(full()).toBe(before)

    await wrapper.find('button').trigger('click')
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(listVersions).toHaveBeenCalledTimes(1)
  })

  it('shows the creator and latest editor while the others load', async () => {
    listVersions.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await render(two)
    await wrapper.find('button').trigger('click')
    expect(rows(wrapper)).toEqual(creatorAndLatest)
    expect(note(wrapper)).toBe('Loading everyone who edited…')
  })

  it.each([
    ['a refusal', new TypeError('Cannot load version history')],
    ['a rate limit', Object.assign(new Error('Too many requests'), { status: 429 })],
  ])('says the list is not complete after %s, and asks again only when it is opened again', async (_, error) => {
    listVersions.mockRejectedValueOnce(error)
    const { wrapper } = await render(two)
    const button = wrapper.find('button')
    await button.trigger('click')
    await vi.waitFor(() => expect(note(wrapper)).toBe('Could not load everyone who edited. There may be others.'))
    expect(rows(wrapper)).toEqual(creatorAndLatest)
    expect(listVersions).toHaveBeenCalledTimes(1)
    await button.trigger('click')
    await button.trigger('click')
    await vi.waitFor(() => expect(note(wrapper)).toBe(''))
    expect(listVersions).toHaveBeenCalledTimes(2)
  })

  it('does not ask for editors of a diagram saved once', async () => {
    const { wrapper } = await render(one)
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toEqual(creatorAndLatest.slice(0, 1))
    expect(wrapper.find('button').attributes('title')).toBeUndefined()
    expect(listVersions).not.toHaveBeenCalled()
  })

  it('says when older edits are not in the list', async () => {
    listVersions.mockResolvedValue({ versions: [save(80, 'maya', DAY_2)], cursor: 'next' })
    const { wrapper } = await render(two)
    await wrapper.find('button').trigger('click')
    await vi.waitFor(() => expect(note(wrapper)).toBe('Latest 50 versions. Other people may have edited earlier.'))
  })

  it('drops the loaded editors when the diagram is refreshed after another save', async () => {
    const { wrapper } = await render(two)
    await wrapper.find('button').trigger('click')
    await vi.waitFor(() => expect(rows(wrapper)[1]).toContain('Edited once'))
    await wrapper.setProps({ attribution: { ...two, lastUpdatedByAccountId: 'alex', updatedAt: '2026-12-13T12:00:00' } })
    expect(rows(wrapper)[1]).toContain('Alex Morgan Last edited Dec 13, 2026')
  })

  it('closes on Escape, returning focus, and on a click outside', async () => {
    const { wrapper } = await render(two)
    const button = wrapper.find('button')
    await button.trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.find(list).exists()).toBe(false)
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find(list).exists()).toBe(false)
  })

  it('opens the existing version history', async () => {
    const { wrapper } = await render(two)
    await wrapper.find('button').trigger('click')
    await wrapper.find('[data-testid=attribution-history]').trigger('click')
    expect(wrapper.emitted('history')).toHaveLength(1)
    expect(wrapper.find(list).exists()).toBe(false)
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
