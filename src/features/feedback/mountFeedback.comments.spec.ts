import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The Comment button's gate in installFeedbackHost (#1047). With the flag off, a
// viewer must load nothing more and ask Confluence nothing more than today.
const flag = vi.hoisted(() => ({ on: false, read: vi.fn() }))
const comments = vi.hoisted(() => ({ loaded: 0, canCommentOn: vi.fn(async () => true) }))
const state = vi.hoisted(() => ({ diagram: {}, diagramAttribution: null as null | Record<string, string> }))

vi.mock('@/apis/aiTitleFeatureFlag', () => ({
  isDiagramCommentsEnabled: async () => { flag.read(); return flag.on },
}))
vi.mock('@/features/diagramComments/confluenceComments', () => {
  comments.loaded += 1
  return { canCommentOn: comments.canCommentOn, commentHostOf: () => ({ id: '123', kind: 'page' }) }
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

describe('installFeedbackHost: the Comment button gate', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
    document.body.innerHTML = ''
    flag.on = false
    flag.read.mockClear()
    comments.loaded = 0
    comments.canCommentOn.mockClear()
    comments.canCommentOn.mockResolvedValue(true)
    ;(store.state as any).diagramAttribution = { customContentId: '9', createdByAccountId: 'creator-1' }
  })
  afterEach(() => vi.unstubAllGlobals())

  it('flag off: reads the flag, loads no comments code, asks no permission, keeps "Feedback"', async () => {
    installFeedbackHost(viewer())
    await settle()
    expect(flag.read).toHaveBeenCalledTimes(1)
    expect(comments.loaded).toBe(0)
    expect(comments.canCommentOn).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('an anonymous viewer: does not even read the flag', async () => {
    flag.on = true
    installFeedbackHost(viewer({ accountId: undefined }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
  })

  it('flag on and the reader may comment: Comment appears and Feedback becomes "Report a bug"', async () => {
    flag.on = true
    installFeedbackHost(viewer())
    await settle()
    expect(comments.canCommentOn).toHaveBeenCalledWith({ id: '123', kind: 'page' })
    expect(document.querySelector('[data-testid="comment-trigger"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Report a bug')
  })

  it('flag on but the reader may not comment (guest, view-only): no entry at all', async () => {
    flag.on = true
    comments.canCommentOn.mockResolvedValue(false)
    installFeedbackHost(viewer())
    await settle()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('waits for the diagram attribution before showing Comment', async () => {
    flag.on = true
    ;(store.state as any).diagramAttribution = null
    installFeedbackHost(viewer())
    await settle()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    ;(store.state as any).diagramAttribution = { customContentId: '9' }
    await settle()
    expect(document.querySelector('[data-testid="comment-trigger"]')).not.toBeNull()
  })

  it('the macro inside the Confluence page editor (isEditing): no flag read, no Comment', async () => {
    flag.on = true
    installFeedbackHost(viewer({ extension: { type: 'confluence:macro', isEditing: true, content: { id: '123', type: 'page' }, location: 'https://example.atlassian.net/wiki/spaces/SD/pages/edit-v2/123' } }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="comment-trigger"]')).toBeNull()
    expect(document.querySelector('[data-testid="feedback-trigger"]')?.getAttribute('aria-label')).toBe('Send feedback')
  })

  it('an editor: no flag read', async () => {
    flag.on = true
    installFeedbackHost(viewer({ extension: { type: 'confluence:macro', macro: { isConfiguring: true }, content: { id: '123' } } }))
    await settle()
    expect(flag.read).not.toHaveBeenCalled()
  })
})
