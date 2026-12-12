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

// F26 (Figma 07.08 panel H): no comment permission, no reply box; the thread stays readable.
describe('ThreadCard for a reader who cannot comment', () => {
  const readOnly = { ...setup, permissions: { comment: false, edit: true } }
  const viewThread = (resolved = false) => ({
    root: { id: '1', authorId: 'me', createdAt: '2026-12-10T00:00:00.000Z', text: 'Why two calls?', diagramId: '9', nonce: 'n1', pin: { x: 10, y: 10 } },
    replies: [{ id: '2', authorId: 'me', createdAt: '2026-12-10T01:00:00.000Z', text: 'Retry.' }],
    resolved: resolved ? { by: 'me', at: '2026-12-10T02:00:00.000Z' } : null,
    pin: { x: 10, y: 10 },
    resolution: resolved ? { by: 'me', at: '2026-12-10T02:00:00.000Z' } : null,
    stale: false,
    staleReason: null,
    elsewhere: false,
  })

  it('shows the comments and replies; no reply box, Resolve or Move pin', () => {
    const store = markRaw(createCommentsStore(readOnly))
    const wrapper = mount(ThreadCard, { props: { store, thread: viewThread() as any } })
    expect(wrapper.get('[data-testid="diagram-comment-thread"]').text()).toContain('Why two calls?')
    expect(wrapper.get('[data-testid="diagram-comment-thread"]').text()).toContain('Retry.')
    expect(wrapper.find('[data-testid="diagram-comment-composer"]').exists()).toBe(false)
    expect(wrapper.find('textarea').exists()).toBe(false)
    expect(wrapper.find('[data-testid="diagram-comment-resolve"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="diagram-comment-move"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="diagram-comment-open-confluence"]').exists()).toBe(true)
  })

  it('a resolved thread has no Reopen', () => {
    const store = markRaw(createCommentsStore(readOnly))
    const wrapper = mount(ThreadCard, { props: { store, thread: viewThread(true) as any } })
    expect(wrapper.find('[data-testid="diagram-comment-reopen"]').exists()).toBe(false)
  })

  it('its accessible name says the thread is read-only', () => {
    const store = markRaw(createCommentsStore(readOnly))
    const wrapper = mount(ThreadCard, { props: { store, thread: viewThread() as any } })
    expect(wrapper.get('[data-testid="diagram-comment-card"]').attributes('aria-label')).toBe('2 comments, read only')
  })

  it('never shows a new-comment composer', () => {
    const store = markRaw(createCommentsStore(readOnly))
    const wrapper = mount(ThreadCard, { props: { store, thread: null } })
    expect(wrapper.find('[data-testid="diagram-comment-composer"]').exists()).toBe(false)
  })
})
