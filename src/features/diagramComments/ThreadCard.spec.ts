import { mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markRaw, nextTick } from 'vue'

vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: vi.fn() }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))

import ThreadCard from './ThreadCard.vue'
import { createCommentsStore } from './commentsStore'

enableAutoUnmount(afterEach)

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

// F3 (PR #1575 user test): the composer stayed 2 rows tall for 3 paragraphs,
// so the text scrolled inside a 40 px box.
describe('ThreadCard composer', () => {
  it('grows with the text up to a limit, then scrolls', async () => {
    const store = markRaw(createCommentsStore(setup))
    const wrapper = mount(ThreadCard, { props: { store, thread: null } })
    const box = wrapper.get('textarea').element as HTMLTextAreaElement
    let content = 120
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => content })
    await wrapper.get('textarea').setValue('One\n\nTwo\n\nThree')
    await nextTick()
    expect(box.style.height).toBe('120px')
    expect(box.style.overflowY).toBe('hidden')
    content = 600
    await wrapper.get('textarea').setValue('long '.repeat(400))
    await nextTick()
    expect(box.style.height).toBe('200px')
    expect(box.style.overflowY).toBe('auto')
  })
})
