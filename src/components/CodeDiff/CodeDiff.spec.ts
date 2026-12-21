import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DefineComponent } from 'vue'
import CodeDiffSfc from './CodeDiff.vue'
import { buildDiffRows } from './diffRows'

// Vue Test Utils 2.2 predates the Vue compiler's inferred slot types.
const CodeDiff = CodeDiffSfc as unknown as DefineComponent<InstanceType<typeof CodeDiffSfc>['$props']>

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Metrics = Partial<Record<'scrollHeight' | 'clientHeight' | 'scrollWidth' | 'clientWidth' | 'scrollTop' | 'scrollLeft', number>>
function setMetrics(element: HTMLElement, metrics: Metrics) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, writable: true, value })
  }
}

describe('CodeDiff', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('limits read-only review to Close and highlights changed words without interpreting markup', () => {
    const wrapper = mount(CodeDiff, { props: {
      readOnly: true,
      originalCode: 'Save order\nkeep\n<old>',
      repairedCode: 'Submit order\nkeep\n<new>',
    } })
    expect(wrapper.findAll('button').map(b => b.attributes('aria-label'))).toEqual(['Close'])
    expect(wrapper.find('footer').exists()).toBe(false)
    expect(wrapper.get('.removed-row .changed-text').text()).toBe('Save')
    expect(wrapper.get('.added-row .changed-text').text()).toBe('Submit')
    expect(wrapper.get('.right-column').text()).toContain('<new>')
    expect(wrapper.find('new').exists()).toBe(false)
    wrapper.unmount()
  })

  it('selects saved deletions across blocks, ignoring common rows', async () => {
    const wrapper = mount(CodeDiff, { props: {
      readOnly: true, originalCode: 'a\nb\nc\nkeep\nd\ne\nf\n', repairedCode: 'keep\nnew\n', canRevert: true,
    } })
    const left = wrapper.findAll('.code-pane')[0].findAll('.code-row')
    await left[2].trigger('pointerdown', { button: 0, pointerId: 3 })
    await left[5].trigger('pointerover', { pointerId: 3 })
    window.dispatchEvent(new Event('pointerup'))
    expect(wrapper.findAll('.selected-row')).toHaveLength(3)
    expect(wrapper.get('.selected-lines').text()).toContain('3 changed lines selected')
    await wrapper.get('[data-testid="review-undo-2"]').trigger('click')
    expect(wrapper.emitted('revert')).toEqual([[[2, 4, 5]]])
    await left[0].trigger('pointerdown', { button: 0, pointerId: 4 })
    await left[3].trigger('pointerdown', { button: 0, pointerId: 5 })
    expect(wrapper.find('.selected-lines').exists()).toBe(false)
    wrapper.unmount()
  })

  it('supports keyboard ranges and clears the transient selection on changing documents', async () => {
    const wrapper = mount(CodeDiff, { props: {
      readOnly: true, originalCode: 'keep\n', repairedCode: 'a\nb\nc\nkeep\n', canRevert: true,
    } })
    const action = wrapper.get('.row-action button')
    await action.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    expect(action.text()).toBe('Revert 2 lines')
    await wrapper.setProps({ repairedCode: 'different\nkeep\n', viewKey: 'openapi' })
    expect(wrapper.find('.selected-lines').exists()).toBe(false)
    expect(wrapper.get('.row-action button').text()).toBe('Revert 1 line')
    wrapper.unmount()
  })

  it('aligns short repair markers with their rows without showing an unusable thumb', async () => {
    const wrapper = mount(CodeDiff, { props: {
      originalCode: 'old\nkeep\nend', repairedCode: 'new\nkeep\nfixed', previewActive: true,
    } })
    const pane = wrapper.get<HTMLElement>('[data-testid="code-diff-right-pane"]')
    setMetrics(pane.element, { clientHeight: 480, scrollHeight: 480 })
    Object.defineProperties(pane.get('.code-row').element, { offsetHeight: { value: 28 }, offsetTop: { value: 12 } })
    expect(wrapper.find('.minimap').exists()).toBe(false)
    await wrapper.setProps({ previewActive: false })
    await flushPromises()
    const marks = wrapper.findAll<HTMLElement>('.change-marker-button')
    expect(marks.map(mark => mark.attributes('aria-label'))).toEqual(['Line 1 · Modified', 'Line 3 · Modified'])
    expect(marks[0].element.style.top).toBe('12px')
    expect(wrapper.find('.minimap-viewport').exists()).toBe(false)
    await marks[1].trigger('click')
    expect(wrapper.get('.change-nav').text()).toContain('2 / 2')
    expect(wrapper.emitted('navigate')).toEqual([[1]])
    expect(wrapper.emitted('apply')).toBeUndefined()
    await wrapper.setProps({ previewActive: true })
    expect(wrapper.find('.minimap').exists()).toBe(false)
    await wrapper.setProps({ previewActive: false, repairedCode: 'old\nkeep\nend' })
    await flushPromises()
    expect(wrapper.find('.minimap').exists()).toBe(false)
    wrapper.unmount()
  })

  it('jumps to a repair block in both panes and scrolls the rail by the repair row height', async () => {
    const before = Array.from({ length: 72 }, (_, i) => 'step ' + (i + 1))
    const after = [...before]
    after[0] = 'changed'
    after[35] = 'fixed'
    const wrapper = mount(CodeDiff, { props: { originalCode: before.join('\n'), repairedCode: after.join('\n') } })
    const panes = wrapper.findAll<HTMLElement>('.code-pane')
    for (const pane of panes) {
      setMetrics(pane.element, { clientHeight: 400, scrollHeight: 2040 })
      Object.defineProperties(pane.findAll('.code-row')[35].element, { offsetTop: { value: 992 }, offsetHeight: { value: 28 } })
    }
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    await wrapper.get('[aria-label="Line 36 · Modified"]').trigger('click')
    expect(panes.map(pane => pane.element.scrollTop)).toEqual([806, 806])
    expect(wrapper.get('.change-nav').text()).toContain('2 / 2')
    await wrapper.get('.minimap').trigger('wheel', { deltaMode: 1, deltaY: 1 })
    expect(panes.map(pane => pane.element.scrollTop)).toEqual([834, 834])
    expect(wrapper.find('.row-action').exists()).toBe(false)
    expect(wrapper.emitted('apply')).toBeUndefined()
    wrapper.unmount()
  })

  it('maps changed blocks to the right source lines and centers both panes without applying anything', async () => {
    const before = Array.from({ length: 72 }, (_, i) => 'step ' + (i + 1))
    const after = [...before]
    after[5] = 'changed'
    after.splice(66, 1)
    after.splice(35, 0, 'inserted')
    const wrapper = mount(CodeDiff, { props: {
      readOnly: true, originalCode: before.join('\n'), repairedCode: after.join('\n'), canRevert: true,
    } })
    const panes = wrapper.findAll<HTMLElement>('.code-pane')
    for (const pane of panes) setMetrics(pane.element, { scrollHeight: 2500, clientHeight: 400 })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    const marks = wrapper.findAll('.change-marker-button')
    expect(marks.map(mark => mark.attributes('aria-label'))).toEqual(['Line 6 · Modified', 'Line 36 · Added', 'Line 67 · Deleted'])
    expect(marks.map(mark => mark.findAll('i').length)).toEqual([2, 1, 1])
    const target = panes[0].findAll('.code-row')[35].element
    Object.defineProperties(target, { offsetTop: { value: 1200 }, offsetHeight: { value: 34 } })
    await marks[1].trigger('click')
    expect(panes.map(pane => pane.element.scrollTop)).toEqual([1017, 1017])
    expect(wrapper.emitted('apply')).toBeUndefined()
    expect(wrapper.emitted('revert')).toBeUndefined()
    await wrapper.get('.minimap-viewport').trigger('keydown', { key: 'Home' })
    expect(panes.map(pane => pane.element.scrollTop)).toEqual([0, 0])
    for (const pane of panes) setMetrics(pane.element, { scrollHeight: 400 })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(wrapper.find('.minimap').exists()).toBe(false)
    wrapper.unmount()
  })

  it('recomputes the review markers across tabs and handles uneven replacements at both edges', async () => {
    const wrapper = mount(CodeDiff, { props: {
      readOnly: true, originalCode: 'old\nextra\nkeep\nlast\n', repairedCode: 'new\nkeep\nlast\n', viewKey: 'mermaid',
    } })
    for (const pane of wrapper.findAll<HTMLElement>('.code-pane')) setMetrics(pane.element, { scrollHeight: 160, clientHeight: 100 })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(wrapper.get('.change-marker-button').attributes('aria-label')).toBe('Line 1 · Modified')
    await wrapper.setProps({ viewKey: 'openapi', repairedCode: 'old\nextra\nkeep\nlast\none\ntwo\n' })
    await flushPromises()
    expect(wrapper.get('.change-marker-button').attributes('aria-label')).toBe('Lines 5–6 · Added')
    expect(wrapper.find('.removed-tick').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps equal horizontal maximum offsets and syncs exact scroll positions', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
    const wrapper = mount(CodeDiff, { props: { originalCode: 'a'.repeat(10), repairedCode: 'b'.repeat(100) } })
    const left = wrapper.get('[data-testid="code-diff-left-pane"]').element as HTMLElement
    const right = wrapper.get('[data-testid="code-diff-right-pane"]').element as HTMLElement
    setMetrics(left, { scrollHeight: 1000, clientHeight: 100, scrollTop: 300, scrollWidth: 1040, clientWidth: 200, scrollLeft: 400 })
    setMetrics(right, { scrollHeight: 1000, clientHeight: 100, scrollTop: 0, scrollWidth: 1000, clientWidth: 160, scrollLeft: 0 })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.code-content')[0].attributes('style')).toContain('128px')
    expect(wrapper.findAll('.code-content')[1].attributes('style')).toContain('88px')
    await wrapper.get('[data-testid="code-diff-left-pane"]').trigger('scroll')
    expect(right.scrollTop).toBe(300)
    expect(right.scrollLeft).toBe(400)
    wrapper.unmount()
  })

  it('uses the rail track bounds for click and drag scrolling', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
    const wrapper = mount(CodeDiff, { props: { originalCode: 'old', repairedCode: 'new' } })
    const pane = wrapper.get('[data-testid="code-diff-right-pane"]').element as HTMLElement
    const left = wrapper.get('[data-testid="code-diff-left-pane"]').element as HTMLElement
    setMetrics(pane, { scrollHeight: 1000, clientHeight: 100, scrollWidth: 300, clientWidth: 200 })
    setMetrics(left, { scrollHeight: 1000, clientHeight: 100, scrollWidth: 300, clientWidth: 240 })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    const track = wrapper.get('[data-testid="code-diff-minimap-track"]').element as HTMLElement
    track.getBoundingClientRect = () => ({ top: 10, bottom: 210, left: 0, right: 40, width: 40, height: 200, x: 0, y: 10, toJSON() {} })

    const down = new Event('pointerdown', { bubbles: true }) as PointerEvent
    Object.defineProperties(down, { clientY: { value: 110 }, pointerId: { value: 1 } })
    track.dispatchEvent(down)
    expect(pane.scrollTop).toBe(450)
    expect(left.scrollTop).toBe(450)

    const move = new Event('pointermove') as PointerEvent
    Object.defineProperties(move, { clientY: { value: 160 }, pointerId: { value: 1 } })
    window.dispatchEvent(move)
    expect(pane.scrollTop).toBe(675)
    expect(left.scrollTop).toBe(675)
    window.dispatchEvent(new Event('pointerup'))
    wrapper.unmount()
  })

  it('keeps the last continuous minimap drag position when moves arrive in one frame', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('ResizeObserver', ResizeObserverStub)
    const wrapper = mount(CodeDiff, { props: { originalCode: 'old', repairedCode: 'new' } })
    const right = wrapper.get('[data-testid="code-diff-right-pane"]').element as HTMLElement
    const left = wrapper.get('[data-testid="code-diff-left-pane"]').element as HTMLElement
    setMetrics(right, { scrollHeight: 1000, clientHeight: 100, scrollWidth: 300, clientWidth: 200 })
    setMetrics(left, { scrollHeight: 1000, clientHeight: 100, scrollWidth: 300, clientWidth: 240 })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    const track = wrapper.get('[data-testid="code-diff-minimap-track"]').element as HTMLElement
    track.getBoundingClientRect = () => ({ top: 10, bottom: 210, left: 0, right: 40, width: 40, height: 200, x: 0, y: 10, toJSON() {} })

    const pointer = (type: string, clientY: number) => {
      const event = new Event(type, { bubbles: true }) as PointerEvent
      Object.defineProperties(event, { clientY: { value: clientY }, pointerId: { value: 2 } })
      return event
    }
    track.dispatchEvent(pointer('pointerdown', 50))
    window.dispatchEvent(pointer('pointermove', 100))
    window.dispatchEvent(pointer('pointermove', 170))
    expect(right.scrollTop).toBe(720)
    expect(left.scrollTop).toBe(720)

    // The mirrored scroll event is consumed as an echo; it cannot roll the
    // source pane back to an earlier drag position.
    left.dispatchEvent(new Event('scroll'))
    expect(right.scrollTop).toBe(720)
    expect(left.scrollTop).toBe(720)
    window.dispatchEvent(new Event('pointerup'))
    wrapper.unmount()
  })

  it('keeps the selected change even when both end changes share the maximum scroll position', async () => {
    const wrapper = mount(CodeDiff, { props: {
      originalCode: 'first\na\nb\nc\nd\ne\nf\nlast',
      repairedCode: 'first\na\nb\nc\nD\ne\nf\nLAST',
    } })
    const panes = wrapper.findAll('.code-pane')
    for (const pane of panes) {
      setMetrics(pane.element as HTMLElement, { scrollHeight: 240, clientHeight: 180 })
      pane.findAll('.code-row').forEach((row, index) => {
        Object.defineProperty(row.element, 'offsetTop', { value: 28 * index })
      })
    }
    const next = wrapper.get<HTMLButtonElement>('[aria-label="Next change"]')
    await next.trigger('click')
    for (const pane of panes) {
      expect(pane.element.scrollTop).toBe(60)
      await pane.trigger('scroll')
    }
    expect(wrapper.get('.change-nav').text()).toContain('2 / 2')
    expect(wrapper.get('.current-change code').text()).toBe('last')
    await next.trigger('click')
    expect(wrapper.get('.change-nav').text()).toContain('1 / 2')
    await wrapper.get('[aria-label="Previous change"]').trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([[1], [0], [1]])
    expect(wrapper.emitted('step')).toEqual([['next', 1], ['next', 0], ['previous', 1]])
    wrapper.unmount()
  })

  it('keeps the grab point when dragging the minimap thumb', async () => {
    const wrapper = mount(CodeDiff, { props: { originalCode: 'old', repairedCode: 'new' } })
    const panes = wrapper.findAll('.code-pane')
    for (const pane of panes) setMetrics(pane.element as HTMLElement, { scrollHeight: 1000, clientHeight: 100, scrollTop: 450 })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    const track = wrapper.get('.minimap-track').element
    const thumb = wrapper.get('.minimap-viewport').element
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 40, 200))
    vi.spyOn(thumb, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 90, 40, 20))
    const pointer = (type: string, y: number) => {
      const event = new Event(type, { bubbles: true })
      Object.defineProperties(event, { clientY: { value: y }, pointerId: { value: 3 } })
      return event
    }
    thumb.dispatchEvent(pointer('pointerdown', 92))
    expect(panes.map(p => p.element.scrollTop)).toEqual([450, 450])
    window.dispatchEvent(pointer('pointermove', 112))
    expect(panes.map(p => p.element.scrollTop)).toEqual([550, 550])
    window.dispatchEvent(pointer('pointercancel', 112))
    window.dispatchEvent(pointer('pointermove', 152))
    expect(panes.map(p => p.element.scrollTop)).toEqual([550, 550])
    wrapper.unmount()
  })

  it('disables Apply while an apply is in progress', async () => {
    const wrapper = mount(CodeDiff, { props: { originalCode: 'old', repairedCode: 'new', applying: true } })
    const button = wrapper.get('.apply-button')
    expect((button.element as HTMLButtonElement).disabled).toBe(true)
    await button.trigger('click')
    expect(wrapper.emitted('apply')).toBeUndefined()
  })

  it('renders separate removal and addition markers and grey padding for unequal changes', () => {
    const wrapper = mount(CodeDiff, { props: { originalCode: 'a\nb\nc\n', repairedCode: 'a\nx\ny\nc\n' } })
    expect(wrapper.findAll('.removed-row')).toHaveLength(1)
    expect(wrapper.findAll('.added-row')).toHaveLength(2)
    expect(wrapper.findAll('.padding-row')).toHaveLength(1)
    expect(wrapper.findAll('.change-marker').map((marker) => marker.text())).toContain('−')
    expect(wrapper.findAll('.change-marker').map((marker) => marker.text())).toContain('+')
  })

  it('places the type selector and document title above the raw comparison', () => {
    const wrapper = mount(CodeDiff, {
      props: { originalCode: 'old', repairedCode: 'new', readOnly: true, context: 'Document title' },
      slots: {
        tabs: '<button type="button">Mermaid</button>',
        summary: '<p class="properties">Title changed</p>',
        'document-title': '<div class="title-comparison">Title</div>',
        comparison: '<div class="plain-text">Raw comparison</div>',
      },
    })
    expect(wrapper.classes()).toContain('read-only')
    expect(wrapper.get('.context').attributes('title')).toBe('Document title')
    expect(wrapper.get('.dialog-tabs button').text()).toBe('Mermaid')
    expect(wrapper.get('.column-headings').attributes('aria-hidden')).toBeUndefined()
    expect(Array.from(wrapper.get('.diff-body').element.children, element => element.className))
      .toEqual(['properties', 'column-headings', 'title-comparison', 'plain-text'])
    wrapper.unmount()
  })

  it('renders a supplied alignment and preserves the default modal for AI repair', () => {
    const wrapper = mount(CodeDiff, {
      props: { originalCode: '', repairedCode: '', alignedDiff: buildDiffRows('before', 'after') },
    })
    expect(wrapper.classes()).not.toContain('read-only')
    expect(wrapper.findAll('.code-row code').map(row => row.text())).toEqual(['before', 'after'])
    wrapper.unmount()
  })

  it('restores both panes and the selected change for unchanged views while keeping focus', async () => {
    const wrapper = mount(CodeDiff, {
      attachTo: document.body,
      props: {
        originalCode: 'first\nb\nc\nd\ne\nlast',
        repairedCode: 'FIRST\nb\nc\nd\ne\nLAST',
        viewKey: 'sequence',
      },
    })
    const panes = wrapper.findAll('.code-pane')
    const [left, right] = panes.map(pane => pane.element as HTMLElement)
    for (const pane of panes) {
      setMetrics(pane.element as HTMLElement, { scrollHeight: 300, clientHeight: 80 })
      pane.findAll('.code-row').forEach((row, index) => {
        Object.defineProperty(row.element, 'offsetTop', { value: 28 * index })
      })
    }
    const next = wrapper.get<HTMLButtonElement>('[aria-label="Next change"]')
    next.element.focus()
    left.scrollLeft = 64
    await panes[0].trigger('scroll')
    await next.trigger('click')
    const sequenceTop = left.scrollTop
    expect(sequenceTop).toBeGreaterThan(0)
    expect(right.scrollLeft).toBe(64)
    expect(right.scrollTop).toBe(sequenceTop)

    await wrapper.setProps({ viewKey: 'mermaid', repairedCode: 'START\nb\nc\nd\ne\nEND' })
    await flushPromises()
    expect([left.scrollTop, right.scrollTop, left.scrollLeft, right.scrollLeft]).toEqual([0, 0, 0, 0])
    expect(wrapper.get('.change-nav').text()).toContain('1 / 2')
    expect(document.activeElement).toBe(next.element)
    right.scrollLeft = 25
    await panes[1].trigger('scroll')
    expect(left.scrollLeft).toBe(25)

    await wrapper.setProps({ viewKey: 'sequence', repairedCode: 'FIRST\nb\nc\nd\ne\nLAST' })
    await flushPromises()
    for (const pane of panes) await pane.trigger('scroll')
    expect([left.scrollTop, right.scrollTop, left.scrollLeft, right.scrollLeft])
      .toEqual([sequenceTop, sequenceTop, 64, 64])
    expect(wrapper.get('.change-nav').text()).toContain('2 / 2')
    expect(document.activeElement).toBe(next.element)

    await wrapper.setProps({ viewKey: 'mermaid', repairedCode: 'UPDATED\nb\nc\nd\ne\nlast' })
    await flushPromises()
    expect([left.scrollTop, right.scrollTop, left.scrollLeft, right.scrollLeft]).toEqual([0, 0, 0, 0])
    expect(document.activeElement).toBe(wrapper.get('.close-button').element)
    wrapper.unmount()
  })

  it('reports each dismissal source and prevents Escape from leaving the dialog', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const ancestorKeydown = vi.fn()
    host.addEventListener('keydown', ancestorKeydown)
    const wrapper = mount(CodeDiff, {
      attachTo: host,
      props: { originalCode: 'old', repairedCode: 'new' },
    })
    const close = wrapper.get('.close-button')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    close.element.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(true)
    expect(ancestorKeydown).not.toHaveBeenCalled()
    await close.trigger('click')
    await wrapper.get('.back-button').trigger('click')
    expect(wrapper.emitted('dismiss')).toEqual([['escape'], ['close'], ['back']])
    expect(wrapper.emitted('close')).toEqual([[], [], []])
    wrapper.unmount()
    host.remove()
  })

  it('wraps keyboard focus through the read-only controls and restores focus on dismissal', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mount(CodeDiff, {
      attachTo: document.body,
      props: { originalCode: 'old', repairedCode: 'new', readOnly: true },
      slots: { tabs: '<button type="button" class="review-tab">Mermaid</button>' },
    })
    const tab = wrapper.get<HTMLButtonElement>('.review-tab')
    const lastPane = wrapper.get<HTMLElement>('[data-testid="code-diff-right-pane"]')
    expect(document.activeElement).toBe(wrapper.get('.close-button').element)
    tab.element.focus()
    await tab.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(lastPane.element)
    await lastPane.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(tab.element)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})
