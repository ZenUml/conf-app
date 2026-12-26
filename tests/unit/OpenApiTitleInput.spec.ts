import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fakeStore = vi.hoisted(() => {
  const state = { diagram: { title: '' } as { title: string } }
  return {
    state,
    dispatch: vi.fn((action: string, payload: string) => {
      if (action === 'updateTitle') state.diagram.title = (payload || '').trim()
    }),
  }
})

vi.mock('@/model/store2', () => ({ default: fakeStore }))
vi.mock('@/apis/aiGenerateTitle', () => ({ default: vi.fn() }))
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ resetFeatureFlagsForTests: vi.fn() }))
vi.mock('@/utils/toast', () => ({ toast: vi.fn() }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))

import OpenApiTitleInput from '@/components/OpenApi/OpenApiTitleInput.vue'
import aiGenerateTitle from '@/apis/aiGenerateTitle'
import { useAutoTitle, TYPEWRITER_MS_PER_CHAR, SPARK_FADEOUT_MS } from '@/composables/useAutoTitle'
import { buildOpenApiAiTitleContent } from '@/model/OpenApi/OpenApiEditorState'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

const SPEC = 'openapi: 3.0.0\ninfo:\n  title: ""\npaths:\n  /items: {}'
const okRes = (text: string) => ({ ok: true, text: async () => text }) as any

describe('OpenApiTitleInput', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    ;(useAutoTitle as any).__resetForTests()
    fakeStore.state.diagram.title = ''
    fakeStore.dispatch.mockClear()
    vi.mocked(trackAnalyticsEvent).mockClear()
    vi.mocked(aiGenerateTitle).mockReset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function renderTitleInput(title = '') {
    const wrapper = mount(OpenApiTitleInput, {
      props: {
        title,
        spec: SPEC,
      },
    })
    await flushPromises()
    return wrapper
  }

  async function finishAnimation(title: string) {
    await flushPromises()
    await vi.advanceTimersByTimeAsync(
      title.length * TYPEWRITER_MS_PER_CHAR + SPARK_FADEOUT_MS + 20,
    )
    await flushPromises()
  }

  it('shows the AI button and generates an OpenAPI title on demand', async () => {
    vi.mocked(aiGenerateTitle).mockResolvedValue(okRes('Inventory API'))
    const wrapper = await renderTitleInput()
    const generateButton = wrapper.find('button[title="Generate title with AI"]')

    expect(generateButton.exists()).toBe(true)
    await generateButton.trigger('click')
    await finishAnimation('Inventory API')

    expect(aiGenerateTitle).toHaveBeenCalledWith({
      dsl: buildOpenApiAiTitleContent(SPEC),
      type: 'OpenAPI specification',
    })
    expect(wrapper.emitted('title-change')).toEqual([['Inventory API']])
    expect(wrapper.find('button[title="Dismiss suggested title"]').exists()).toBe(true)
    const eventProps = {
      feature_area: 'ai',
      surface: 'editor',
      macro_type: 'openapi',
      generation_source: 'user',
      prompt_length: buildOpenApiAiTitleContent(SPEC).length,
    }
    expect(trackAnalyticsEvent).toHaveBeenNthCalledWith(1, 'ai_title_generation_requested', eventProps)
    expect(trackAnalyticsEvent).toHaveBeenNthCalledWith(2, 'ai_title_generation_succeeded', eventProps)
  })

  it('dismisses a generated title back to empty', async () => {
    vi.mocked(aiGenerateTitle).mockResolvedValue(okRes('Inventory API'))
    const wrapper = await renderTitleInput()

    await wrapper.find('button[title="Generate title with AI"]').trigger('click')
    await finishAnimation('Inventory API')
    await wrapper.find('button[title="Dismiss suggested title"]').trigger('click')

    expect(wrapper.emitted('title-change')).toEqual([['Inventory API'], ['']])
    expect(fakeStore.dispatch).toHaveBeenLastCalledWith('updateTitle', '')
    expect(trackAnalyticsEvent).toHaveBeenLastCalledWith('ai_title_dismissed', {
      feature_area: 'ai',
      surface: 'editor',
    })
  })

  it('auto-generates after the OpenAPI spec debounce when the title is empty', async () => {
    vi.mocked(aiGenerateTitle).mockResolvedValue(okRes('Inventory API'))
    await renderTitleInput()

    await vi.advanceTimersByTimeAsync(1499)
    expect(aiGenerateTitle).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(aiGenerateTitle).toHaveBeenCalledTimes(1)
  })

  it('emits manual edits and records one modification per generated title', async () => {
    vi.mocked(aiGenerateTitle).mockResolvedValue(okRes('Inventory API'))
    const wrapper = await renderTitleInput()
    await wrapper.get('button[title="Generate title with AI"]').trigger('click')
    await finishAnimation('Inventory API')
    await wrapper.setProps({ title: 'Inventory API' })

    const input = wrapper.get('input')
    await input.setValue('Inventory v2 API')
    await input.setValue('Inventory v3 API')

    expect(wrapper.emitted('title-change')).toEqual([
      ['Inventory API'],
      ['Inventory v2 API'],
      ['Inventory v3 API'],
    ])
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(
      ([event]) => event === 'ai_title_modified',
    )).toEqual([['ai_title_modified', { feature_area: 'ai', surface: 'editor' }]])
  })

  it('cancels an in-flight suggestion when an empty title is restored with the spec', async () => {
    const wrapper = await renderTitleInput()
    vi.mocked(aiGenerateTitle).mockResolvedValue(okRes('Inventory API'))
    await wrapper.get('button[title="Generate title with AI"]').trigger('click')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('input').element.readOnly).toBe(true)

    await wrapper.setProps({ spec: SPEC.replace('/items', '/restored'), restoreRevision: 1 })
    await finishAnimation('Inventory API')
    await vi.advanceTimersByTimeAsync(1500)

    expect(wrapper.get<HTMLInputElement>('input').element.readOnly).toBe(false)
    expect(wrapper.emitted('title-change')).toBeUndefined()
    expect(aiGenerateTitle).toHaveBeenCalledTimes(1)
    expect(fakeStore.dispatch).not.toHaveBeenCalled()
  })
})
