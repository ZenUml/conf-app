import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils'

const fakeStore = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  const state = reactive({ diagram: { title: '', diagramType: 'sequence', code: 'A->B: hi' } as any })
  return {
    state,
    dispatch: vi.fn((action: string, payload: any) => {
      if (action === 'updateTitle') state.diagram.title = (payload || '').trim()
    }),
  }
})
vi.mock('@/model/store2', () => ({ default: fakeStore }))
vi.mock('@/apis/aiGenerateTitle', () => ({ default: vi.fn().mockResolvedValue({ ok: true, text: async () => 'T' }) }))
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ resetFeatureFlagsForTests: vi.fn() }))
vi.mock('@/utils/toast', () => ({ toast: vi.fn() }))

import DiagramTitleInput from '@/components/Header/DiagramTitleInput.vue'
import { notifyAiTitleSaved, useAutoTitle } from '@/composables/useAutoTitle'
import EventBus from '@/EventBus'
import aiGenerateTitle from '@/apis/aiGenerateTitle'
import Example from '@/utils/sequence/Example'

// The fake store is reactive, so a component left mounted would react to later tests.
enableAutoUnmount(afterEach)

describe('DiagramTitleInput', () => {
  beforeEach(() => {
    ;(useAutoTitle as any).__resetForTests()
    fakeStore.dispatch.mockClear()
    fakeStore.state.diagram.title = ''
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('shows the manual generate button', async () => {
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    expect(wrapper.find('button[title="Generate title with AI"]').exists()).toBe(true)
  })

  it('dispatches updateTitle and locks auto on manual typing', async () => {
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    await wrapper.find('input').setValue('My own title')
    expect(fakeStore.dispatch).toHaveBeenCalledWith('updateTitle', 'My own title')
    expect((useAutoTitle() as any).hasManuallyEditedTitle.value).toBe(true)
  })

  it('re-enables auto-generation when user clears the title', async () => {
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    // Type a title — locks auto-gen
    await wrapper.find('input').setValue('My title')
    expect((useAutoTitle() as any).hasManuallyEditedTitle.value).toBe(true)
    // Clear the title — should re-enable auto-gen
    await wrapper.find('input').setValue('')
    expect((useAutoTitle() as any).hasManuallyEditedTitle.value).toBe(false)
  })

  it('flashes the error border on the flash-title-error event', async () => {
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    EventBus.$emit('flash-title-error')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.border-red-400').exists()).toBe(true)
  })

  it('shows trailing spaces while focused even though the store trims on commit', async () => {
    fakeStore.state.diagram.title = 'Class'
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    const input = wrapper.find('input')
    await input.trigger('focus')
    await input.setValue('Class ')
    expect(input.element.value).toBe('Class ')
  })

  it('blurs the field on Enter', async () => {
    const wrapper = mount(DiagramTitleInput)
    await flushPromises()
    const input = wrapper.find('input')
    await input.trigger('focus')
    await input.trigger('keydown', { key: 'Enter' })
    expect(document.activeElement).not.toBe(input.element)
  })

  // A new macro opens on sample code, and auto-title names it within seconds.
  // That title must not outlive the sample.
  describe('title generated from the untouched sample', () => {
    const okRes = (text: string) => ({ ok: true, text: async () => text }) as any
    const settle = async () => {
      await vi.advanceTimersByTimeAsync(6000)
      await flushPromises()
    }
    const setDiagram = (patch: any) => Object.assign(fakeStore.state.diagram, patch)
    const title = () => fakeStore.state.diagram.title
    let wrapper: any

    beforeEach(() => {
      setDiagram({
        title: '', diagramType: 'sequence', isNew: true,
        code: Example.Sequence, mermaidCode: Example.Mermaid, plantUmlCode: Example.PlantUml,
      })
      vi.mocked(aiGenerateTitle).mockReset().mockImplementation(async ({ dsl }: any) => {
        if (dsl.includes('OrderController')) return okRes('Order Creation Flow')
        if (dsl.includes('Request submitted')) return okRes('Request Review Process')
        if (dsl.includes('Cart')) return okRes('Checkout Stock Check')
        return okRes('Login Token Flow')
      })
    })
    afterEach(() => {
      setDiagram({ title: '', diagramType: 'sequence', code: 'A->B: hi' })
    })

    const openOnSample = async () => {
      wrapper = mount(DiagramTitleInput)
      await settle()
      expect(title()).toBe('Order Creation Flow')
    }

    it('is replaced when the sample is replaced', async () => {
      await openOnSample()
      setDiagram({ code: 'Cart->Stock: check' })
      await settle()
      expect(title()).toBe('Checkout Stock Check')
    })

    it('is replaced after a switch to Mermaid and new code there', async () => {
      await openOnSample()
      setDiagram({ diagramType: 'mermaid' })
      await settle()
      expect(title()).toBe('Request Review Process')
      setDiagram({ mermaidCode: 'flowchart LR\n  Cart --> Stock' })
      await settle()
      expect(title()).toBe('Checkout Stock Check')
    })

    it('is replaced when the code changed while the sample title was still being generated', async () => {
      let release!: (r: any) => void
      vi.mocked(aiGenerateTitle).mockImplementationOnce(() => new Promise((r) => { release = r }))
      wrapper = mount(DiagramTitleInput)
      await vi.advanceTimersByTimeAsync(1600)
      setDiagram({ code: 'Cart->Stock: check' })
      await vi.advanceTimersByTimeAsync(3000)
      release(okRes('Order Creation Flow'))
      await settle()
      expect(title()).toBe('Checkout Stock Check')
    })

    it('stays when the replacement request fails, and is not retried in a loop', async () => {
      await openOnSample()
      vi.mocked(aiGenerateTitle).mockClear().mockResolvedValue({ ok: false, text: async () => 'nope' } as any)
      setDiagram({ code: 'Cart->Stock: check' })
      await settle()
      await settle()
      expect(title()).toBe('Order Creation Flow')
      expect(aiGenerateTitle).toHaveBeenCalledTimes(1)
    })

    it('is not requested again when the editor only adds a trailing newline', async () => {
      await openOnSample()
      setDiagram({ code: `${Example.Sequence}\n` })
      await settle()
      expect(aiGenerateTitle).toHaveBeenCalledTimes(1)
    })

    it('never replaces a title the user typed', async () => {
      await openOnSample()
      await wrapper.find('input').setValue('My own title')
      setDiagram({ code: 'Cart->Stock: check' })
      await settle()
      expect(title()).toBe('My own title')
    })

    it('never replaces a title that came from elsewhere, such as a restored draft', async () => {
      await openOnSample()
      setDiagram({ title: 'Restored draft title', code: 'Cart->Stock: check' })
      await settle()
      expect(title()).toBe('Restored draft title')
    })

    it('replaces once: a title for the user\'s own code is kept on later edits', async () => {
      await openOnSample()
      setDiagram({ code: 'Cart->Stock: check' })
      await settle()
      setDiagram({ code: 'Login->Token: issue' })
      await settle()
      expect(title()).toBe('Checkout Stock Check')
    })

    it('is kept once the user has published it', async () => {
      await openOnSample()
      notifyAiTitleSaved({ title: 'Order Creation Flow' })
      setDiagram({ code: 'Cart->Stock: check' })
      await settle()
      expect(title()).toBe('Order Creation Flow')
    })

    // A whole diagram pasted over the example (the editor announces it): the
    // example's title goes with the example, like a blank diagram's.
    describe('when a pasted diagram replaces the sample', () => {
      const PASTED = 'Cart->Stock: check'
      const replaceSample = () => {
        EventBus.$emit('example-replaced', Example.Sequence)
        setDiagram({ code: PASTED })
      }
      const fail = () =>
        vi.mocked(aiGenerateTitle).mockResolvedValue({ ok: false, text: async () => 'nope' } as any)

      it('is removed at once, then named from the pasted diagram', async () => {
        await openOnSample()
        replaceSample()
        expect(title()).toBe('')
        await settle()
        expect(title()).toBe('Checkout Stock Check')
      })

      it('stays removed when naming the pasted diagram fails', async () => {
        await openOnSample()
        fail()
        replaceSample()
        await settle()
        expect(title()).toBe('')
      })

      it('never arrives when it was still being generated', async () => {
        let release!: (r: any) => void
        vi.mocked(aiGenerateTitle).mockImplementationOnce(() => new Promise((r) => { release = r }))
        wrapper = mount(DiagramTitleInput)
        await vi.advanceTimersByTimeAsync(1600)
        fail()
        replaceSample()
        release(okRes('Order Creation Flow'))
        await settle()
        expect(title()).toBe('')
      })

      it.each([
        ['before the pasted diagram is named', 0],
        ['after it', 6000],
      ])('comes back with the sample on undo %s', async (_when, wait) => {
        await openOnSample()
        replaceSample()
        await vi.advanceTimersByTimeAsync(wait)
        await flushPromises()
        setDiagram({ code: Example.Sequence })
        await settle()
        expect(title()).toBe('Order Creation Flow')
        // Redo is the replacement again.
        fail()
        setDiagram({ code: PASTED })
        await settle()
        expect(title()).toBe('')
      })

      it('leaves a title the user typed, on replace and on undo', async () => {
        await openOnSample()
        await wrapper.find('input').setValue('My own title')
        replaceSample()
        await settle()
        expect(title()).toBe('My own title')
        setDiagram({ code: Example.Sequence })
        await settle()
        expect(title()).toBe('My own title')
      })

      it('keeps a title the user typed after the replacement, on undo', async () => {
        await openOnSample()
        replaceSample()
        await wrapper.find('input').setValue('My own title')
        setDiagram({ code: Example.Sequence })
        await settle()
        expect(title()).toBe('My own title')
      })

      it('leaves a title that came from elsewhere', async () => {
        await openOnSample()
        setDiagram({ title: 'Restored draft title' })
        replaceSample()
        await settle()
        expect(title()).toBe('Restored draft title')
      })
    })
  })
})
