import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The diagram-comments gate in installFeedbackHost (#1047, pins). With the flag
// off, a viewer must load nothing more and ask Confluence nothing more than today.
const flag = vi.hoisted(() => ({ on: false, read: vi.fn() }))
const comments = vi.hoisted(() => ({
  loaded: 0,
  canComment: true,
  start: vi.fn(),
}))
const state = vi.hoisted(() => ({ diagram: {}, diagramAttribution: null as null | Record<string, string> }))

vi.mock('@/apis/aiTitleFeatureFlag', () => ({
  isDiagramCommentsEnabled: async () => { flag.read(); return flag.on },
}))
vi.mock('@/features/diagramComments/mountDiagramComments', async () => {
  comments.loaded += 1
  const { reactive, computed } = await import('vue')
  return {
    startDiagramComments: async (ctx: unknown) => {
      comments.start(ctx)
      const state = reactive({ placing: false, listOpen: false })
      return { canComment: comments.canComment, setup: { pins: true }, state, open: computed(() => []), togglePlacing: () => {} }
    },
  }
})
vi.mock('@/model/store2', async () => {
  const { reactive } = await import('vue')
  return { default: { state: reactive(state) } }
})
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  getSessionReplayId: vi.fn(),
  registerAnalyticsSuperProperties: vi.fn(),
}))

import store from '@/model/store2'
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

describe('installFeedbackHost: the diagram-comments gate', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
    document.body.innerHTML = ''
    flag.on = false
    flag.read.mockClear()
    comments.loaded = 0
    comments.canComment = true
    comments.start.mockClear()
    ;(store.state as any).diagramAttribution = { customContentId: '9', createdByAccountId: 'creator-1' }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('flag off: reads the flag, loads no comments code, asks Confluence nothing, keeps "Feedback"', async () => {
    installFeedbackHost(viewer())
    await settle()
    expect(flag.read).toHaveBeenCalledTimes(1)
    expect(comments.loaded).toBe(0)
    expect(comments.start).not.toHaveBeenCalled()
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

  it('flag on and the reader may comment: comments start, Comment appears and Feedback becomes "Report a bug"', async () => {
    flag.on = true
    installFeedbackHost(viewer())
    await settle()
    expect(comments.start).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="comment-trigger"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Report a bug')
  })

  it('flag on but the reader may not comment: comments still start (pins and threads), but no Comment button', async () => {
    flag.on = true
    comments.canComment = false
    installFeedbackHost(viewer())
    await settle()
    expect(comments.start).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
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
})
