import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/model/globals/forgeGlobal', async importOriginal => ({ ...(await importOriginal<object>()), getView: vi.fn(async () => ({ close: vi.fn() })) }))

import CommentsModal from './CommentsModal.vue'
import type { CommentsModalContext } from './commentsModal'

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
const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })

/** A Confluence that keeps the comments posted to it. */
function confluence() {
  const comments: unknown[] = []
  request.mockImplementation(async (url: string, method: string, body?: any) => {
    if (url === '/wiki/api/v2/footer-comments' && method === 'POST') {
      comments.push({ id: '77', version: { number: 1, createdAt: '2026-12-10T00:00:00.000Z', authorId: 'me' }, body: { atlas_doc_format: { value: body.body.value } } })
      return res(201)
    }
    if (url.includes('/footer-comments?')) return res(200, { results: comments, _links: {} })
    if (url.includes('/children?')) return res(200, { results: [], _links: {} })
    if (url.includes('/properties')) return res(200, { results: [] })
    if (url.includes('users-bulk')) return res(200, { results: [{ accountId: 'me', displayName: 'Peng Xiao', accountType: 'atlassian' }] })
    throw new Error(`unexpected ${method} ${url}`)
  })
}

describe('CommentsModal', () => {
  // F25 (PR #1575 user test): after Post the modal showed an empty "New comment"
  // box, so the reader could not see the comment and might post it again.
  it('after Post shows the posted thread, not an empty composer', async () => {
    confluence()
    const context: CommentsModalContext = { setup, view: { kind: 'compose', pin: { x: 40, y: 40 } }, token: 't' }
    const wrapper = mount(CommentsModal, { props: { context, requestPicture: () => new Promise<never>(() => {}) } })
    await flushPromises()
    await wrapper.get('[data-testid="diagram-comment-input"]').setValue('Is this idempotent?')
    await wrapper.get('[data-testid="diagram-comment-composer"]').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[data-testid="diagram-comment-composer"] textarea[aria-label="Comment"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="diagram-comment-thread"]').text()).toContain('Is this idempotent?')
  })
})
