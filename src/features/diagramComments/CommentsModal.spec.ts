import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => vi.fn())
const closeView = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/model/globals/forgeGlobal', async importOriginal => ({ ...(await importOriginal<object>()), getView: vi.fn(async () => ({ close: closeView })) }))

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
  // N10 (round-3 user test): the modal stayed plain white. The macro that serves
  // the picture shares this frame's thread (same origin), so asking for it at
  // mount ran the capture before the modal's first paint. Paint first, then ask.
  it('asks for the diagram picture only after its first paint, and shows the loading state before that', async () => {
    confluence()
    const frames: FrameRequestCallback[] = []
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length })
    const picture = vi.fn(() => new Promise<never>(() => {}))
    const context: CommentsModalContext = { setup, view: { kind: 'list' }, token: 't' }
    const wrapper = mount(CommentsModal, { props: { context, requestPicture: picture } })
    await flushPromises()
    expect(wrapper.get('[data-testid="diagram-comments-modal-picture"]').text()).toContain('Loading the diagram')
    expect(picture).not.toHaveBeenCalled()
    while (frames.length) { frames.shift()!(0); await flushPromises() }
    expect(picture).toHaveBeenCalledTimes(1)
    raf.mockRestore()
  })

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

  // Round 10 (PR #1575, 197 px): a reader who typed and posted as soon as the
  // modal's text box appeared saved a comment without px/py, so it had no pin
  // after reload. The modal set the draft pin only after its first read of the
  // comments. The pin the macro sent is the composer's from the moment it opens.
  it('a comment posted while the first read is still running keeps the pin it was opened with', async () => {
    request.mockClear()
    confluence()
    const serve = request.getMockImplementation()!
    let releaseRead!: () => void
    const held = new Promise<void>(resolve => { releaseRead = resolve })
    let posted = false
    // The first read answers with what Confluence held before the Post, and
    // only after the Post and its own read have finished.
    request.mockImplementation(async (url: string, method: string, body?: any) => {
      if (method === 'POST') posted = true
      if (posted) return serve(url, method, body)
      const before = await (await serve(url, method, body)).json()
      const copy = JSON.parse(JSON.stringify(before))
      await held
      return res(200, copy)
    })
    const context: CommentsModalContext = { setup, view: { kind: 'compose', pin: { x: 40, y: 40 } }, token: 't' }
    const wrapper = mount(CommentsModal, { props: { context, requestPicture: () => new Promise<never>(() => {}) } })
    await wrapper.get('[data-testid="diagram-comment-input"]').setValue('Posted at once')
    await wrapper.get('[data-testid="diagram-comment-composer"]').trigger('submit')
    await flushPromises()
    const post = request.mock.calls.find(([url, method]) => url === '/wiki/api/v2/footer-comments' && method === 'POST')
    expect(post).toBeDefined()
    const href = JSON.stringify(post![2]).match(/zenumlDiagram=[^"\\]*/)![0]
    expect(href).toContain('px=40')
    expect(href).toContain('py=40')
    releaseRead()
    await flushPromises()
    expect(wrapper.get('[data-testid="diagram-comment-thread"]').text()).toContain('Posted at once')
  })

  // N14 (round-2 user test): Cancel in the composer left an empty list in the
  // modal, a dead end. The modal was opened to write one comment; Cancel ends it.
  it('Cancel in the composer closes the modal', async () => {
    confluence()
    closeView.mockClear()
    const context: CommentsModalContext = { setup, view: { kind: 'compose', pin: { x: 40, y: 40 } }, token: 't' }
    const wrapper = mount(CommentsModal, { props: { context, requestPicture: () => new Promise<never>(() => {}) } })
    await flushPromises()
    const cancel = wrapper.findAll('button').find(b => b.text() === 'Cancel')!
    await cancel.trigger('click')
    await flushPromises()
    expect(closeView).toHaveBeenCalledTimes(1)
  })

  // N10: Esc did not close the modal while focus was in it (Forge closes on Esc
  // only when focus is in the host page).
  it('Esc closes the modal', async () => {
    confluence()
    closeView.mockClear()
    const context: CommentsModalContext = { setup, view: { kind: 'thread', threadId: 'x' }, token: 't' }
    mount(CommentsModal, { props: { context, requestPicture: () => new Promise<never>(() => {}) }, attachTo: document.body })
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(closeView).toHaveBeenCalledTimes(1)
  })

  // F26: a read-only reader never gets a composer in the modal, even if a
  // compose view reaches it.
  it('a read-only reader opening the modal on a compose view gets the list, no composer', async () => {
    confluence()
    const context: CommentsModalContext = { setup: { ...setup, permissions: { comment: false, edit: false } }, view: { kind: 'compose', pin: { x: 40, y: 40 } }, token: 't' }
    const wrapper = mount(CommentsModal, { props: { context, requestPicture: () => new Promise<never>(() => {}) } })
    await flushPromises()
    expect(wrapper.find('[data-testid="diagram-comment-composer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="diagram-comment-card"][aria-label="New comment"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="diagram-comments-list"]').exists()).toBe(true)
  })
})
