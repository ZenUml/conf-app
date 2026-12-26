import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markRaw } from 'vue'
// Measuring is counted (and sized) through boxOf, not Element.prototype: other
// spec files in the shared jsdom override getBoundingClientRect on subclasses.
const box = vi.hoisted(() => ({ size: { left: 0, top: 0, width: 0, height: 0 } }))
vi.mock('./pinGeometry', async importOriginal => {
  const real = await importOriginal<typeof import('./pinGeometry')>()
  return { ...real, boxOf: vi.fn(() => ({ ...box.size })) }
})
import { boxOf } from './pinGeometry'
// F9: what the layer asks to bring into view; the page viewport is faked per test.
const view = vi.hoisted(() => ({ fullyVisible: true, brought: [] as unknown[] }))
vi.mock('./bringIntoView', () => ({
  bringIntoView: (box: unknown) => { view.brought.push(box) },
  unlessFullyVisible: (_el: Element, then: () => void) => { if (!view.fullyVisible) then(); return () => {} },
}))
import PinLayer from './PinLayer.vue'
import { createCommentsStore } from './commentsStore'
import { revealLinkedThread } from './revealLinkedThread'

// The pin layer measures the drawing only when something moved it. Review of
// PR 1575: it re-observed a "new" surface every frame and measured forever
// (480 getBoundingClientRect calls in 2 s with no input). Each measure reads two boxes.

/** A ResizeObserver like the browser's: a newly observed target gets one callback. */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets = new Set<Element>()
  constructor(private readonly callback: () => void) { FakeResizeObserver.all.push(this) }
  observe(target: Element) {
    this.targets.add(target)
    queueMicrotask(() => this.callback())
  }
  unobserve(target: Element) { this.targets.delete(target) }
  disconnect() { this.targets.clear() }
  /** The browser reports a size change of `target`. */
  static resize(target: Element) {
    for (const observer of FakeResizeObserver.all) if (observer.targets.has(target)) observer.callback()
  }
}

let frames: FrameRequestCallback[] = []
/** Run the frames queued so far, and the microtasks they queue. */
async function runFrames(times = 1) {
  for (let i = 0; i < times; i += 1) {
    const due = frames
    frames = []
    due.forEach(cb => cb(0))
    await Promise.resolve()
    await Promise.resolve()
  }
}

function drawDiagram() {
  document.body.innerHTML = `
    <div class="diagram-viewport"><svg><g class="svg-pan-zoom_viewport"></g></svg></div>
    <div id="zenuml-diagram-comments"></div>`
}

const setup = {
  host: { id: '1', kind: 'page' as const },
  pageUrl: 'https://example.atlassian.net/wiki/spaces/SD/pages/1/T',
  localId: 'L1',
  diagramId: '9',
  diagramTitle: 'T',
  macroType: 'mermaid' as const,
  me: 'me',
  pins: true,
  permissions: { comment: true, edit: true },
}

enableAutoUnmount(afterEach)

describe('PinLayer: measuring', () => {
  const rects = vi.mocked(boxOf)

  beforeEach(() => {
    FakeResizeObserver.all = []
    frames = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    drawDiagram()
    box.size = { left: 0, top: 0, width: 0, height: 0 }
    rects.mockClear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const mountLayer = () => mount(PinLayer, {
    attachTo: '#zenuml-diagram-comments',
    props: { store: markRaw(createCommentsStore(setup)), openModal: () => {}, openInConfluence: () => {} },
  })

  it('stops measuring when nothing moves', async () => {
    mountLayer()
    await runFrames(5)
    rects.mockClear()
    await runFrames(20)
    expect(rects).not.toHaveBeenCalled()
    expect(frames).toHaveLength(0)
  })

  it('looks up the element of a resolved thread too, so its card does not call it gone', async () => {
    const store = createCommentsStore({ ...setup, macroType: 'sequence', diagramVersion: 4 })
    const pin = { x: 10, y: 20, dv: 3, anchor: { kind: 'zs', key: 'key1', ox: 50, oy: 50 } }
    store.state.threads = [{ root: { id: '1', pin }, replies: [], resolved: { by: 'me', at: 't' } }] as any
    const element = document.querySelector('.diagram-viewport')!
    box.size = { left: 0, top: 0, width: 200, height: 100 }
    mount(PinLayer, {
      attachTo: '#zenuml-diagram-comments',
      props: {
        store: markRaw(store),
        anchors: markRaw({ anchorAt: () => null, find: () => ({ element, certain: true }) }),
        openModal: () => {},
        openInConfluence: () => {},
      },
    })
    await runFrames(5)
    expect(store.view.value[0].staleReason).toBeNull()
    expect(store.state.located['1']).toMatchObject({ certain: true })
  })

  it('keeps watching the macro body after it starts watching the drawing', async () => {
    mountLayer()
    await runFrames(5)
    rects.mockClear()
    FakeResizeObserver.resize(document.body)
    await runFrames(1)
    expect(rects).toHaveBeenCalled()
  })

  it('measures again when the drawing\'s window changes size', async () => {
    mountLayer()
    await runFrames(5)
    rects.mockClear()
    FakeResizeObserver.resize(document.querySelector('.diagram-viewport')!)
    await runFrames(1)
    expect(rects).toHaveBeenCalled()
  })

  it('a mouse move without a button pressed measures nothing; a drag (pan) measures', async () => {
    mountLayer()
    await runFrames(5)
    rects.mockClear()
    window.dispatchEvent(new MouseEvent('pointermove', { buttons: 0 }))
    await runFrames(1)
    expect(rects).not.toHaveBeenCalled()
    window.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 }))
    await runFrames(1)
    expect(rects).toHaveBeenCalled()
  })
})

describe('PinLayer: a macro too short for the card grows while it is open', () => {
  beforeEach(() => {
    FakeResizeObserver.all = []
    frames = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('innerWidth', 500)
    vi.stubGlobal('innerHeight', 300)
    drawDiagram()
    document.body.style.minHeight = ''
    // The drawing fills the 500 x 300 macro.
    box.size = { left: 0, top: 0, width: 500, height: 300 }
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.style.minHeight = ''
  })

  function mountWith(pins: Record<string, { x: number; y: number }>) {
    const store = markRaw(createCommentsStore(setup))
    store.state.threads = Object.entries(pins).map(([id, pin]) => ({
      root: { id, authorId: 'me', createdAt: '2026-12-10T00:00:00.000Z', text: 't', diagramId: '9', nonce: `n${id}`, pin },
      replies: [],
      resolved: null,
    }))
    store.state.status = 'ready'
    const wrapper = mount(PinLayer, { attachTo: '#zenuml-diagram-comments', props: { store, openModal: vi.fn(), openInConfluence: () => {} } })
    return Object.assign(store, { wrapper })
  }

  const cardAt = () => {
    const el = document.querySelector<HTMLElement>('.dc-card-place')
    return el && { left: el.style.left, top: el.style.top, width: el.style.width }
  }

  // F9 (PR #1575 user test): after a back-link, and for the composer near the
  // viewport bottom, the card opened below the fold.
  it('a card that opens partly outside the page viewport is brought into view with its pin; one in view is left alone', async () => {
    view.brought = []
    view.fullyVisible = false
    const store = mountWith({ a: { x: 20, y: 20 }, b: { x: 30, y: 30 } })
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    await new Promise(resolve => setTimeout(resolve, 450))
    expect(view.brought).toHaveLength(1)
    expect(view.brought[0]).toMatchObject({ width: expect.any(Number), height: expect.any(Number) })
    view.fullyVisible = true
    store.select('b')
    await runFrames(2)
    await new Promise(resolve => setTimeout(resolve, 450))
    expect(view.brought).toHaveLength(1)
  })

  // Round 10 (PR #1575): the modal composer could post before it had its pin.
  // The composer in the macro is drawn from the draft pin, so it never shows
  // without one: comment mode alone draws no text box.
  it('comment mode without a pin draws no composer; placing the pin draws it', async () => {
    const store = mountWith({})
    await runFrames(2)
    store.startPlacing()
    await runFrames(2)
    await flushPromises()
    expect(document.querySelector('[data-testid="diagram-comment-composer"]')).toBeNull()
    store.placeAt({ x: 30, y: 30 })
    await runFrames(2)
    await flushPromises()
    expect(document.querySelector('.dc-card-place [data-testid="diagram-comment-composer"]')).not.toBeNull()
  })

  // N2 (round-2 user test): a pin could be placed only with a pointer.
  it('keyboard: Enter in comment mode places the pin at the centre of the visible drawing, arrows nudge it, Enter on a button does not place', async () => {
    const store = mountWith({})
    await runFrames(2)
    const key = (k: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }))
    store.startPlacing()
    const button = document.createElement('button')
    document.body.appendChild(button)
    key('Enter', button)
    expect(store.state.draftPin).toBeNull()
    // The Comment button that started comment mode still has focus: its Enter
    // places the pin instead of leaving the mode.
    const trigger = document.createElement('button')
    trigger.dataset.testid = 'comment-trigger'
    document.body.appendChild(trigger)
    expect(key('Enter', trigger)).toBe(false)
    expect(store.state.draftPin).toMatchObject({ x: 50, y: 50 })
    store.state.draftPin = null
    key('Enter')
    expect(store.state.draftPin).toMatchObject({ x: 50, y: 50 })
    key('ArrowRight')
    key('ArrowUp', document.body, { shiftKey: true })
    expect(store.state.draftPin).toMatchObject({ x: 52, y: 40 })
    const input = document.createElement('textarea')
    document.body.appendChild(input)
    key('ArrowLeft', input)
    expect(store.state.draftPin).toMatchObject({ x: 52, y: 40 })
  })

  // N2 caveat (round-3 user test): after Enter placed the draft, focus went to
  // the text box, so the arrows moved the caret, not the pin, and nothing said
  // how to move it. A pin placed by keyboard keeps focus, the card says how to
  // move it, and Enter or Tab goes on to the text box.
  it('keyboard: a pin placed by Enter keeps the arrows; the card says so; Enter or Tab then goes to the text box', async () => {
    const store = mountWith({})
    await runFrames(2)
    const key = (k: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }))
    store.startPlacing()
    key('Enter')
    await runFrames(2)
    await flushPromises()
    const input = () => document.querySelector<HTMLTextAreaElement>('.dc-card-place textarea')
    expect(input()).not.toBeNull()
    expect(document.activeElement).not.toBe(input())
    expect(document.querySelector('[data-testid="diagram-comment-key-hint"]')?.textContent).toContain('Arrow keys move the pin')
    key('ArrowRight')
    expect(store.state.draftPin).toMatchObject({ x: 52, y: 50 })
    expect(key('Enter')).toBe(false)
    await flushPromises()
    expect(document.activeElement).toBe(input())
    expect(document.querySelector('[data-testid="diagram-comment-key-hint"]')).toBeNull()
    expect(store.state.draftPin).toMatchObject({ x: 52, y: 50 })
  })

  it('keyboard: Tab after a keyboard-placed pin goes to the text box', async () => {
    const store = mountWith({})
    await runFrames(2)
    store.startPlacing()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await runFrames(2)
    await flushPromises()
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    document.body.dispatchEvent(tab)
    await flushPromises()
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('.dc-card-place textarea'))
  })

  it('a pin with no room beside or above/below: the macro grows while the card is open and shrinks back on close', async () => {
    const store = mountWith({ mid: { x: 50, y: 80 } })
    await runFrames(2)
    store.select('mid')
    await runFrames(2)
    expect(document.querySelector('[data-testid="diagram-comment-card"]')).not.toBeNull()
    expect(Number.parseInt(document.body.style.minHeight, 10)).toBeGreaterThan(300)
    store.select(null)
    await runFrames(2)
    expect(document.body.style.minHeight).toBe('')
  })

  it('switching to a pin that fits beside it brings the macro back to its own height', async () => {
    const store = mountWith({ mid: { x: 50, y: 80 }, edge: { x: 10, y: 20 } })
    await runFrames(2)
    store.select('mid')
    await runFrames(2)
    expect(document.body.style.minHeight).not.toBe('')
    store.select('edge')
    await runFrames(2)
    expect(document.querySelector('[data-testid="diagram-comment-card"]')).not.toBeNull()
    expect(document.body.style.minHeight).toBe('')
  })

  // F26: a reader who cannot comment sees the pins and opens them; C and a
  // click on the drawing never start comment mode.
  it('read-only reader: pins show and open, C does nothing, no comment mode', async () => {
    const store = markRaw(createCommentsStore({ ...setup, permissions: { comment: false, edit: true } }))
    store.state.threads = [{
      root: { id: 'a', authorId: 'me', createdAt: '2026-12-10T00:00:00.000Z', text: 't', diagramId: '9', nonce: 'na', pin: { x: 20, y: 20 } },
      replies: [],
      resolved: null,
    }]
    store.state.status = 'ready'
    mount(PinLayer, { attachTo: '#zenuml-diagram-comments', props: { store, openModal: vi.fn(), openInConfluence: () => {} } })
    await runFrames(2)
    expect(document.querySelectorAll('[data-testid="diagram-comment-pin"]').length).toBe(1)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }))
    expect(store.state.placing).toBe(false)
    document.querySelector<HTMLElement>('[data-testid="diagram-comment-pin"]')!.click()
    expect(store.state.selectedId).toBe('a')
  })

  it('opening and closing the list leaves no extra height', async () => {
    const store = mountWith({ mid: { x: 50, y: 80 } })
    await runFrames(2)
    store.select('mid')
    await runFrames(2)
    store.state.listOpen = true
    await runFrames(2)
    store.state.listOpen = false
    store.select(null)
    await runFrames(2)
    expect(document.body.style.minHeight).toBe('')
  })

  it('the frame following the grown body does not move the card, resize the pins or shrink the macro again', async () => {
    const store = mountWith({ mid: { x: 50, y: 80 } })
    await runFrames(2)
    store.select('mid')
    await runFrames(2)
    const grown = document.body.style.minHeight
    const before = cardAt()
    expect(grown).not.toBe('')
    // Forge resizes the iframe to the taller body: the window is now that tall.
    vi.stubGlobal('innerHeight', Number.parseInt(grown, 10))
    window.dispatchEvent(new Event('resize'))
    await runFrames(3)
    expect(cardAt()).toEqual(before)
    expect(document.body.style.minHeight).toBe(grown)
    // Still the 300 px macro's small pins: the grown height is the card's, not the macro's.
    expect(document.querySelectorAll('.dc-pin--dot')).toHaveLength(1)
  })

  it('unmounting with a card open gives the macro its own height back', async () => {
    const store = mountWith({ mid: { x: 50, y: 80 } })
    await runFrames(2)
    store.select('mid')
    await runFrames(2)
    expect(document.body.style.minHeight).not.toBe('')
    store.wrapper.unmount()
    expect(document.body.style.minHeight).toBe('')
  })

  it('opens the card where it covers no other pin (Conf App division, 2026-12-10)', async () => {
    // Right of `a` would cover `b`; below `a` (growing the macro) covers nothing.
    const store = mountWith({ a: { x: 10, y: 10 }, b: { x: 80, y: 20 } })
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    expect(cardAt()).toMatchObject({ left: '0px', top: '38px' })
  })

  // Staging ffa313ebc, graph with pages at 1440px: with the list docked beside
  // the diagram, a row's card opened over the list (the card's room was the
  // whole macro, list included).
  it('with the list docked, the card stays beside the diagram, off the list', async () => {
    vi.stubGlobal('innerWidth', 1040)
    vi.stubGlobal('innerHeight', 480)
    const side = document.createElement('div')
    side.id = 'zenuml-comments-sidebar'
    document.body.appendChild(side)
    // The drawing's window shrinks to 706 px; the list takes the rest.
    box.size = { left: 0, top: 41, width: 706, height: 439 }
    const store = mountWith({ a: { x: 60, y: 40 } })
    store.state.listOpen = true
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    const left = Number.parseInt(cardAt()!.left, 10)
    expect(left + 360).toBeLessThanOrEqual(706)
  })

  // N5 leftover (round-3 user test): while the list docked, the draw.io pin was
  // drawn about 75 px off its node for up to 2 s, then moved. A docking or
  // undocking list hides the pins until the drawing holds still, then draws
  // them once, in place.
  it('pins are hidden while the list docks and the drawing moves, and come back once it holds still', async () => {
    vi.stubGlobal('innerWidth', 1040)
    vi.stubGlobal('innerHeight', 480)
    const side = document.createElement('div')
    side.id = 'zenuml-comments-sidebar'
    document.body.appendChild(side)
    box.size = { left: 0, top: 41, width: 1040, height: 439 }
    const store = mountWith({ a: { x: 50, y: 50 } })
    await runFrames(2)
    const pins = () => document.querySelectorAll('[data-testid="diagram-comment-pin"]').length
    expect(pins()).toBe(1)
    store.state.listOpen = true
    await flushPromises()
    expect(pins()).toBe(0)
    // The drawing shrinks beside the list over a few frames.
    box.size = { left: 0, top: 41, width: 800, height: 439 }
    await runFrames(1)
    box.size = { left: 0, top: 41, width: 706, height: 439 }
    await runFrames(1)
    expect(pins()).toBe(0)
    await runFrames(4)
    expect(pins()).toBe(1)
  })

  // N4 (round-2 user test): a back-link to a resolved thread opened it in the
  // docked list but left the page at the top, the macro off-screen.
  it('a resolved thread a back-link opens in the docked list is brought into view', async () => {
    vi.stubGlobal('innerWidth', 1040)
    vi.stubGlobal('innerHeight', 480)
    view.brought = []
    view.fullyVisible = false
    const side = document.createElement('div')
    side.id = 'zenuml-comments-sidebar'
    document.body.appendChild(side)
    box.size = { left: 0, top: 41, width: 706, height: 439 }
    const store = mountWith({ a: { x: 60, y: 40 } })
    store.state.threads[0].resolved = { by: 'me', at: '2026-12-10T00:00:00.000Z' } as never
    await runFrames(2)
    await revealLinkedThread(store, 'na', async () => true)
    await runFrames(2)
    await new Promise(resolve => setTimeout(resolve, 450))
    expect(document.querySelector('[data-testid="diagram-comment-thread"]')).not.toBeNull()
    expect(view.brought).toHaveLength(1)
  })

  // N4, a macro too narrow for the list: the modal opened on the plain list,
  // not on the thread the back-link names.
  it('in a macro too narrow for the list, a revealed resolved thread opens in the modal as that thread', async () => {
    const store = mountWith({ a: { x: 60, y: 40 } })
    store.state.threads[0].resolved = { by: 'me', at: '2026-12-10T00:00:00.000Z' } as never
    await runFrames(2)
    await revealLinkedThread(store, 'na', async () => true)
    await runFrames(2)
    expect((store.wrapper.props('openModal') as ReturnType<typeof vi.fn>).mock.calls).toEqual([[{ kind: 'thread', threadId: 'a' }]])
  })

  // Staging a037a1535, Graph at 1440px: a card that opened right reached the
  // macro edge, and the "Report a bug" tab (an existing control, above the
  // comments layer) drew over its reply box. The card keeps clear of the tab.
  it('the card keeps clear of the Report a bug tab at the right edge', async () => {
    vi.stubGlobal('innerWidth', 1040)
    vi.stubGlobal('innerHeight', 480)
    document.body.insertAdjacentHTML('beforeend', '<div id="zenuml-feedback-host"><div class="feedback-edge"></div></div>')
    box.size = { left: 0, top: 41, width: 1040, height: 439 }
    // Pin centre at 634 + 14: right of it the card would run to 1030.
    const store = mountWith({ a: { x: 61, y: 40 } })
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    const left = Number.parseInt(cardAt()!.left, 10)
    expect(left + 360).toBeLessThanOrEqual(1040 - 32)
  })

  // R2 (round-3 user test): in a 360-392 px macro the room left of the tab is
  // narrower than the card, so the card took the whole width and the tab
  // covered Post, the close button or the text box edge. The card narrows to
  // the room left of the tab instead.
  it.each([
    ['top right', { x: 95, y: 8 }, 381],
    ['bottom right', { x: 95, y: 92 }, 381],
    ['any pin at 360 px', { x: 50, y: 50 }, 360],
  ])('a card in a narrow macro keeps clear of the Report a bug tab (%s)', async (_name, pin, width) => {
    vi.stubGlobal('innerWidth', width)
    vi.stubGlobal('innerHeight', 393)
    document.body.insertAdjacentHTML('beforeend', '<div id="zenuml-feedback-host"><div class="feedback-edge"></div></div>')
    box.size = { left: 0, top: 41, width, height: 352 }
    const store = mountWith({ a: pin })
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    const card = cardAt()!
    expect(card).not.toBeNull()
    expect(Number.parseInt(card.left, 10) + Number.parseInt(card.width, 10)).toBeLessThanOrEqual(width - 32)
  })

  // Conf App division decision (2026-12-11): a pin near the top painted over
  // the header title. Pins and the card belong to the drawing: the layer is
  // clipped at the top of the drawing's window; the pin keeps its position.
  it('pins near the top keep their position but do not paint over the header strip', async () => {
    vi.stubGlobal('innerWidth', 1040)
    vi.stubGlobal('innerHeight', 480)
    box.size = { left: 0, top: 41, width: 1040, height: 439 }
    const store = mountWith({ a: { x: 10, y: 1 } })
    await runFrames(2)
    const layer = document.querySelector<HTMLElement>('[data-testid="diagram-comments-layer"]')!
    expect(layer.style.clipPath).toBe('inset(41px 0px 0px 0px)')
    expect(document.querySelectorAll('[data-testid="diagram-comment-pin"]').length).toBe(1)
    store.wrapper.unmount()
  })

  // N13 (PR #1575 user test round 2, reproduced on staging eabf32b60): a
  // 381 x 393 px Sequence macro, pin near the bottom, 258 px between the header
  // and the pin. The 158 px composer opened below and grew the macro to 563 px:
  // placement used a 240 px floor instead of the card's measured height, so
  // "above" did not fit. The owner's rule prefers a place that does not grow.
  it('uses the card\'s measured height: a card that fits above the pin opens there and the macro does not grow', async () => {
    vi.stubGlobal('innerWidth', 381)
    vi.stubGlobal('innerHeight', 393)
    box.size = { left: 0, top: 41, width: 381, height: 352 }
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('dc-card-place') ? 158 : 0
    })
    try {
      const store = mountWith({ low: { x: 10, y: 75 } })
      await runFrames(2)
      store.select('low')
      await runFrames(3)
      const card = cardAt()!
      const pinY = 41 + 0.75 * 352
      expect(Number.parseInt(card.top, 10) + 158).toBeLessThanOrEqual(pinY)
      expect(Number.parseInt(card.top, 10)).toBeGreaterThanOrEqual(41)
      expect(document.body.style.minHeight).toBe('')
    } finally {
      height.mockRestore()
    }
  })

  // N3 (PR #1575 user test round 2, reproduced on staging eabf32b60 with a
  // real mouse): Resolve sat over a Mermaid node. No click reached the
  // diagram, but once the card closed the browser re-ran hover under the still
  // pointer (one pointerover, no pointermove) and the node started
  // "Highlighting connections". After a card closes, hover reaches the diagram
  // again only once the pointer moves.
  it('a card closing under a still pointer does not hover the diagram; the next pointer move does', async () => {
    const store = mountWith({ a: { x: 10, y: 20 } })
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    document.querySelector('.svg-pan-zoom_viewport')!.appendChild(node)
    const seen: string[] = []
    for (const type of ['pointerover', 'mouseover']) node.addEventListener(type, () => seen.push(type))
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    expect(document.querySelector('.dc-card-place')).not.toBeNull()
    store.select(null)
    await runFrames(2)
    node.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(seen).toEqual([])
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 5, clientY: 5 }))
    node.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    expect(seen).toEqual(['pointerover'])
  })

  it('with the list docked and less than a card of drawing beside it, the card still opens in the macro', async () => {
    vi.stubGlobal('innerWidth', 660)
    vi.stubGlobal('innerHeight', 480)
    const side = document.createElement('div')
    side.id = 'zenuml-comments-sidebar'
    document.body.appendChild(side)
    box.size = { left: 0, top: 41, width: 327, height: 439 }
    const openModal = vi.fn()
    const store = markRaw(createCommentsStore(setup))
    store.state.threads = [{ root: { id: 'a', authorId: 'me', createdAt: '2026-12-10T00:00:00.000Z', text: 't', diagramId: '9', nonce: 'na', pin: { x: 50, y: 40 } }, replies: [], resolved: null }]
    store.state.status = 'ready'
    store.state.listOpen = true
    mount(PinLayer, { attachTo: '#zenuml-diagram-comments', props: { store, openModal, openInConfluence: () => {} } })
    await runFrames(2)
    store.select('a')
    await runFrames(2)
    expect(cardAt()).not.toBeNull()
    expect(openModal).not.toHaveBeenCalled()
  })
})

// F16 (PR #1575 user test): in comment mode a pointer over a Mermaid node
// started its connection trace, and the trace's toast stayed over the new pin.
// In comment mode the diagram is only a place to put the pin.
describe('PinLayer: comment mode keeps the pointer from the diagram', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    drawDiagram()
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('hover and click reach a diagram node only outside comment mode', async () => {
    const store = markRaw(createCommentsStore(setup))
    mount(PinLayer, { attachTo: '#zenuml-diagram-comments', props: { store, openModal: () => {}, openInConfluence: () => {} } })
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    document.querySelector('.svg-pan-zoom_viewport')!.appendChild(node)
    const seen: string[] = []
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'click']) node.addEventListener(type, () => seen.push(type))
    const fire = () => {
      node.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      node.dispatchEvent(new MouseEvent('pointerenter'))
      node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      node.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    fire()
    expect(seen).toEqual(['pointerover', 'pointerenter', 'mouseover', 'click'])
    seen.length = 0
    store.startPlacing()
    await Promise.resolve()
    fire()
    expect(seen).toEqual([])
  })
})
