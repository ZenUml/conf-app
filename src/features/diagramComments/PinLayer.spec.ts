import { mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markRaw } from 'vue'
import PinLayer from './PinLayer.vue'
import { createCommentsStore } from './commentsStore'

// The pin layer measures the drawing only when something moved it. Review of
// PR 1575: it re-observed a "new" surface every frame and measured forever
// (480 getBoundingClientRect calls in 2 s with no input).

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
  let rects: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    FakeResizeObserver.all = []
    frames = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    drawDiagram()
    rects = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  })
  afterEach(() => {
    rects.mockRestore()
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
