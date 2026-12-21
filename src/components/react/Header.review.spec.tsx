import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Header from './Header'
import EventBus from '@/EventBus'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { startEditJourney, endEditJourney } from '@/utils/journeyTracking'
import { loadDraft, saveDraft, clearDraft, getCachedCloudId } from '@/utils/draftStore'
import { DiagramType } from '@/model/Diagram/Diagram'
import store from '@/model/store2'

vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isAiChatEnabled: async () => false }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/features/autoRepair/OpenApiRepairSurfaces', () => ({ OpenApiRepairSettings: () => null }))
vi.mock('@/components/react/OpenApiTitleInput', () => ({ default: () => null }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: () => () => {} }))

const original = '# retain this comment\nopenapi: 3.0.3\ninfo: { title: Orders, version: 1 }\npaths: {}'
const edited = original.replace('Orders', 'Sales')
const addedTag = '\ntags: [{ name: warehouse }]'
const scope = 'edit:openapi-test'
const undoChange = '[data-testid="undo-change"]'
const save = vi.fn()
const status = () => document.querySelector('.document-status')?.textContent
const change = (code: string) => {
  window.specContent = code
  window.diagram.code = code
  window.specListeners.forEach(fn => fn(code))
}
const click = async (selector: string, index = 0) => {
  const button = document.querySelectorAll<HTMLButtonElement>(selector)[index]
  expect(button, selector).toBeTruthy()
  await act(async () => { button!.click(); await nextTick() })
}

describe('OpenAPI saved-document review', () => {
  let root: Root
  let container: HTMLDivElement
  let previous: typeof store.state.diagram
  let globals: Pick<Window, 'editor' | 'specListeners' | 'diagram' | 'specContent'>
  const show = HTMLDialogElement.prototype.showModal
  const close = HTMLDialogElement.prototype.close

  beforeEach(async () => {
    vi.clearAllMocks()
    previous = store.state.diagram
    globals = { editor: window.editor, specListeners: window.specListeners, diagram: window.diagram, specContent: window.specContent }
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    window.diagram = { id: 'openapi-test', diagramType: DiagramType.OpenApi, title: 'Orders', code: original }
    store.state.diagram = window.diagram
    window.specContent = original
    window.specListeners = []
    window.editor = { specActions: { updateSpec: change } }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await clearDraft(scope)
    await act(async () => { root.render(<Header saveAndExit={save} />) })
    await nextTick()
  })

  afterEach(async () => {
    endEditJourney('cancelled')
    act(() => root.unmount())
    container.remove()
    HTMLDialogElement.prototype.showModal = show
    HTMLDialogElement.prototype.close = close
    Object.assign(window, globals)
    store.state.diagram = previous
    await clearDraft(scope)
  })

  it('undoes and redoes the YAML title block while preserving the other change and the draft', async () => {
    const spec = edited + addedTag
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    expect(document.querySelectorAll(undoChange)).toHaveLength(2)
    await click(undoChange)
    const remaining = original + addedTag
    expect(window.specContent).toBe(remaining)
    expect(window.diagram).toMatchObject({ title: 'Orders', code: remaining })
    expect(await loadDraft(scope)).toMatchObject({ title: 'Orders', code: remaining })
    expect(status()).toContain('1 change')
    expect(document.querySelectorAll(undoChange)).toHaveLength(1)

    expect(document.querySelector('[data-testid="redo-change"]')?.textContent).toBe('Redo')
    await click('[data-testid="redo-change"]')
    expect(window.specContent).toBe(spec)
    expect(window.diagram).toMatchObject({ title: 'Sales', code: spec })
    expect(await loadDraft(scope)).toMatchObject({ title: 'Sales', code: spec })
    expect(status()).toContain('2 changes')
    expect(document.querySelectorAll(undoChange)).toHaveLength(2)
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps the YAML edits and shows a review error when a different window owns the draft', async () => {
    const spec = edited + addedTag
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    const key = 'zenuml.draft.' + getCachedCloudId() + '.' + scope
    localStorage.setItem(key, JSON.stringify({ code: 'other', savedAt: Date.now() }))
    await click(undoChange, 1)
    expect(document.querySelector('.code-diff-overlay [role="alert"]')).toBeTruthy()
    expect(window.specContent).toBe(spec)
    expect(window.diagram).toMatchObject({ title: 'Sales', code: spec })
    expect((await loadDraft(scope))?.code).toBe('other')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_change_restore_failed', expect.objectContaining({
      diff_review_type: 'openapi', diff_change_index: 2, diff_failure_kind: 'draft_update_failed',
    }))
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('diff_change_undone', expect.anything())
  })

  it('keeps the original baseline through draft restore and cancels pending writes on discard', async () => {
    const journey = startEditJourney('api', 'dialog', { macroType: 'openapi', operationMode: 'edit' })
    expect(status()).toBe('No changes')
    const draft = { code: edited, title: 'Sales', savedAt: Date.now() }
    await saveDraft(scope, draft)
    await act(async () => { EventBus.$emit('draft-restore', { scope, draft }) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    expect(document.querySelector('.review-tabs')).toBeNull()
    expect(document.querySelector('[data-testid="code-diff-left-pane"]')?.textContent).toContain('Orders')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_review_opened', expect.objectContaining({
      macro_type: 'openapi', diff_review_type: 'openapi', diff_change_count: 1, journey_id: journey,
    }))
    await click('.discard-action')
    await click('dialog .danger')
    expect(window.diagram).toMatchObject({ id: 'openapi-test', title: 'Orders', code: original })
    expect(status()).toBe('No changes')
    expect(await loadDraft(scope)).toBeNull()
    expect(save).not.toHaveBeenCalled()
    endEditJourney('cancelled')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_authoring_ended', expect.objectContaining({
      journey_id: journey, diff_review_used: true, diff_discarded: true, authoring_outcome: 'cancelled',
    }))
  })

  it('leaves a newer draft in another window untouched when discard cannot safely clear storage', async () => {
    await act(async () => { change(edited) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('.discard-action')
    const key = 'zenuml.draft.' + getCachedCloudId() + '.' + scope
    localStorage.setItem(key, JSON.stringify({ code: 'other', savedAt: Date.now() }))
    await click('dialog .danger')
    expect(document.querySelector('dialog [role="alert"]')).toBeTruthy()
    expect(window.specContent).toBe(edited)
    expect((await loadDraft(scope))?.code).toBe('other')
  })

  it('sends review counts with Publish and advances the baseline only after success', async () => {
    await act(async () => { change(edited) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('.apply-button')
    expect(save).toHaveBeenCalledWith({ diff_change_count: 1, diff_tab_count: 1, diff_reviewed: true })
    await act(async () => { EventBus.$emit('save-error', new Error('retry')) })
    expect(status()).toContain('1 change')
    await click('.review-entry')
    await click('.apply-button')
    await act(async () => { EventBus.$emit('saved', 'openapi-test') })
    expect(status()).toBe('No changes')
  })
})
