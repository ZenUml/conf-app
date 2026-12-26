import { flushPromises } from '@vue/test-utils'
import type { App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The diagram-comments gate in installFeedbackHost (#1047, pins). With the flag
// off, a viewer must load nothing more and ask Confluence nothing more than today.
const flag = vi.hoisted(() => ({ on: false, read: vi.fn() }))
const comments = vi.hoisted(() => ({
  loaded: 0,
  start: vi.fn(),
}))
// Confluence's operations answer for the reader on the host page.
const confluence = vi.hoisted(() => ({
  status: 200,
  operations: [{ operation: 'create', targetType: 'comment' }] as Array<{ operation: string; targetType: string }>,
  request: vi.fn(),
}))
vi.mock('@/utils/byline/confluenceRequest', () => ({
  requestConfluenceJson: async (url: string, method: string) => {
    confluence.request(url, method)
    return { ok: confluence.status < 300, status: confluence.status, json: async () => ({ operations: confluence.operations }) }
  },
}))
const state = vi.hoisted(() => ({ diagram: {}, diagramAttribution: null as null | Record<string, string> }))

const openModal = vi.hoisted(() => vi.fn())
vi.mock('@/model/globals/forgeGlobal', async importOriginal => ({ ...await importOriginal<object>(), openModal }))
const follow = vi.hoisted(() => vi.fn())
vi.mock('@/features/diagramLink/linkReveal', () => ({ followDiagramLinks: async (ctx: unknown) => { follow(ctx) } }))

vi.mock('@/apis/aiTitleFeatureFlag', () => ({
  isDiagramCommentsEnabled: async () => { flag.read(); return flag.on },
}))
vi.mock('@/features/diagramComments/mountDiagramComments', async () => {
  comments.loaded += 1
  const { reactive, computed } = await import('vue')
  return {
    startDiagramComments: async (ctx: unknown, gate: { permissions: { comment: boolean } }) => {
      comments.start(ctx, gate)
      const state = reactive({ placing: false, listOpen: false })
      return { canComment: gate.permissions.comment, setup: { pins: true }, state, open: computed(() => []), togglePlacing: () => {} }
    },
  }
})
vi.mock('@/model/store2', async () => {
  const { reactive } = await import('vue')
  return { default: { state: reactive(state) } }
})
const track = vi.hoisted(() => vi.fn())
const replayId = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: track,
  getSessionReplayId: replayId,
  registerAnalyticsSuperProperties: vi.fn(),
}))

import EventBus from '@/EventBus'
import store from '@/model/store2'
import { headerComments } from '@/features/diagramComments/headerEntry'
import { installFeedbackHost } from './mountFeedback'

const viewer = (extra: Record<string, unknown> = {}) => ({
  moduleKey: 'zenuml-mermaid-macro-lite',
  accountId: 'reader-1',
  localId: 'L1',
  extension: { type: 'confluence:macro', content: { id: '123', type: 'page' }, location: 'https://example.atlassian.net/wiki/x' },
  ...extra,
})

async function settle() {
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
}

/**
 * Unmount the installed host. Its 'open-feedback' listener sits on tiny-emitter,
 * which outlives the spec file (`isolate: false`): left mounted, it would answer
 * a later file's event and open a real modal there.
 */
function unmountHost() {
  const host = document.getElementById('zenuml-feedback-host') as (HTMLElement & { __vue_app__?: App }) | null
  host?.__vue_app__?.unmount()
  host?.remove()
}

describe('installFeedbackHost: the diagram-comments gate', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
    document.body.innerHTML = ''
    flag.on = false
    flag.read.mockClear()
    comments.loaded = 0
    comments.start.mockClear()
    confluence.status = 200
    confluence.operations = [{ operation: 'create', targetType: 'comment' }]
    confluence.request.mockClear()
    follow.mockClear()
    track.mockClear()
    headerComments.value = null
    ;(store.state as any).diagramAttribution = { customContentId: '9', version: 1, createdByAccountId: 'creator-1' }
  })
  afterEach(() => {
    unmountHost()
    vi.unstubAllGlobals()
  })

  it('flag off: reads the flag, loads no comments code, asks Confluence nothing, keeps "Feedback"', async () => {
    installFeedbackHost(viewer())
    await settle()
    expect(flag.read).toHaveBeenCalledTimes(1)
    expect(comments.loaded).toBe(0)
    expect(comments.start).not.toHaveBeenCalled()
    // main does not follow later same-tab link clicks: nothing polls the page url.
    expect(follow).not.toHaveBeenCalled()
    expect(headerComments.value).toBeNull()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('an anonymous viewer: does not even read the flag (no pins, no buttons)', async () => {
    flag.on = true
    installFeedbackHost(viewer({ accountId: undefined }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
    expect(comments.start).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
  })

  it('flag on and the reader may comment: comments start, the header gets the Comment button and Feedback becomes "Report a bug"', async () => {
    flag.on = true
    installFeedbackHost(viewer())
    await settle()
    expect(comments.start).toHaveBeenCalledTimes(1)
    // A same-tab click on a comment's back-link does not reload the macro (F1).
    expect(follow).toHaveBeenCalledTimes(1)
    // The viewer header shows the Comment button (Figma 07.10); not the feedback host.
    expect(headerComments.value?.canComment).toBe(true)
    expect(document.querySelector('#zenuml-feedback-host [data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Report a bug')
  })

  // F26 (owner, 2026-12-11): a reader who can view the page but not comment
  // reads the pins and threads, read-only. Feedback keeps its own name: the
  // header has no Comment button for this reader (Figma 07.08 panel H).
  it('flag on but the reader may not comment: comments start read-only; the header gets the list entry; "Feedback" stays', async () => {
    flag.on = true
    confluence.operations = [{ operation: 'read', targetType: 'page' }]
    installFeedbackHost(viewer())
    await settle()
    expect(comments.start).toHaveBeenCalledTimes(1)
    expect(comments.start.mock.calls[0][1].permissions).toEqual({ comment: false, edit: false })
    expect(headerComments.value?.canComment).toBe(false)
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('the permission read fails: one load_failed event with the reason, then read-only (not hidden, not writable)', async () => {
    flag.on = true
    confluence.status = 500
    installFeedbackHost(viewer())
    await settle()
    expect(track.mock.calls.filter(c => c[0] === 'diagram_comment_load_failed')).toEqual([[
      'diagram_comment_load_failed',
      expect.objectContaining({ feature_area: 'diagram_comments', surface: 'viewer', failure_reason: 'permissions', http_status: 500 }),
    ]])
    expect(comments.start).toHaveBeenCalledTimes(1)
    expect(comments.start.mock.calls[0][1].permissions).toEqual({ comment: false, edit: false })
    expect(headerComments.value?.canComment).toBe(false)
  })

  it('reads permissions only once the diagram is known (an unsynced macro asks Confluence nothing)', async () => {
    flag.on = true
    ;(store.state as any).diagramAttribution = null
    installFeedbackHost(viewer())
    await settle()
    expect(confluence.request).not.toHaveBeenCalled()
    ;(store.state as any).diagramAttribution = { customContentId: '9', version: 1 }
    await settle()
    expect(confluence.request).toHaveBeenCalledTimes(1)
    expect(comments.start).toHaveBeenCalledTimes(1)
  })

  it('a macro with no host content id: no permission read, no comments', async () => {
    flag.on = true
    installFeedbackHost(viewer({ extension: { type: 'confluence:macro', location: 'https://example.atlassian.net/wiki/x' } }))
    await settle()
    expect(confluence.request).not.toHaveBeenCalled()
    expect(comments.start).not.toHaveBeenCalled()
  })

  it('the macro inside the Confluence page editor (isEditing): no flag read, no comments', async () => {
    flag.on = true
    installFeedbackHost(viewer({ extension: { type: 'confluence:macro', isEditing: true, content: { id: '123', type: 'page' }, location: 'https://example.atlassian.net/wiki/spaces/SD/pages/edit-v2/123' } }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
    expect(comments.start).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('an editor: no flag read', async () => {
    flag.on = true
    installFeedbackHost(viewer({ extension: { type: 'confluence:macro', macro: { isConfiguring: true }, content: { id: '123' } } }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
  })

  it("opens the feedback modal on 'open-feedback', and not after the host is unmounted", async () => {
    // The replay id answers late, so the modal is requested after the event returns.
    replayId.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve('replay-1'), 20)))
    openModal.mockClear()
    installFeedbackHost(viewer())
    await settle()

    EventBus.$emit('open-feedback')
    await vi.waitFor(() => expect(openModal).toHaveBeenCalled())
    expect(openModal.mock.calls).toEqual([[{
      resource: 'main',
      size: 'medium',
      context: {
        macroMode: 'feedback',
        feedbackToken: expect.any(String),
        viewerReplayId: 'replay-1',
        feedbackContext: expect.objectContaining({ surface: 'viewer', userAccountId: 'reader-1', macroUuid: 'L1', contentId: '123' }),
      },
      onClose: expect.any(Function),
    }]])

    unmountHost()
    EventBus.$emit('open-feedback')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(openModal).toHaveBeenCalledTimes(1)
  })
})
