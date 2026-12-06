import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

// F04: the publish-block note says "Your changes are kept in this browser".
// That holds only if the draft saver keeps writing while Publish is blocked.
const h = vi.hoisted(() => ({ save: vi.fn(), cancel: vi.fn(), scopes: [] as string[] }))

vi.mock('@/utils/draftStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/draftStore')>()
  return {
    ...actual,
    makeDebouncedDraftSaver: (scope: string) => {
      h.scopes.push(scope)
      return { save: h.save, cancel: h.cancel, flush: vi.fn() }
    },
    loadDraft: vi.fn(async () => null),
  }
})
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/apis/aiTitleFeatureFlag', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>()
  return { ...actual, isAiChatEnabled: vi.fn().mockResolvedValue(false) }
})

import Header from '@/components/Header/Header.vue'
import store from '@/model/store2/'
import { DiagramType } from '@/model/Diagram/Diagram'

enableAutoUnmount(afterEach)

describe('Header — publish block keeps the draft', () => {
  afterEach(() => { store.commit('setPublishBlock', null) })

  it('still saves the local draft while Publish is blocked', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.id = '4242'
    store.commit('updateCode2', 'A->B: before')
    store.commit('setPublishBlock', 'same-page-duplicate')
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    expect(wrapper.find('[data-testid="publish-block-note"]').exists()).toBe(true)
    expect(h.scopes.at(-1)).toBe('edit:4242')

    store.commit('updateCode2', 'A->B: edited while blocked')
    await flushPromises()

    expect(h.save).toHaveBeenCalled()
    expect(h.save.mock.calls.at(-1)?.[0]).toMatchObject({ code: 'A->B: edited while blocked' })
  })
})
