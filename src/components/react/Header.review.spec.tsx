import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { nextTick } from 'vue'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Header from './Header'
import EventBus from '@/EventBus'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { startEditJourney, endEditJourney } from '@/utils/journeyTracking'
import { loadDraft, saveDraft, clearDraft } from '@/utils/draftStore'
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

  const dialog = HTMLDialogElement.prototype
  const nativeDialog = { showModal: dialog.showModal, close: dialog.close }
  afterAll(() => Object.assign(dialog, nativeDialog))
  beforeEach(async () => {
    Object.assign(dialog, { showModal: vi.fn(), close: vi.fn() })
    vi.clearAllMocks()
    previous = store.state.diagram
    globals = { editor: window.editor, specListeners: window.specListeners, diagram: window.diagram, specContent: window.specContent }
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
    Object.assign(window, globals)
    store.state.diagram = previous
    await clearDraft(scope)
  })

  it('keeps the YAML source, comments and derived title untouched when closing a pending review', async () => {
    const spec = edited + addedTag
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    expect(document.querySelector('.context')?.textContent).toBe('Sales · OpenAPI · 2 changes')
    expect(document.querySelector('.title-comparison')).toBeNull()
    expect(document.querySelector('[data-testid="confirm-changes"]')).toBeNull()
    expect(document.querySelectorAll('.row-action button')).toHaveLength(2)
    expect(document.querySelectorAll('.added-row')).toHaveLength(2)
    await click('.row-action button')
    expect(window.specContent).toBe(spec)
    await click('.close-button')
    expect(document.activeElement).toBe(document.querySelector('.review-entry'))
    expect(window.specContent).toBe(spec)
    expect(window.diagram).toMatchObject({ title: 'Sales', code: spec })
    expect(status()).toContain('2 changes')
    expect(save).not.toHaveBeenCalled()
  })

  it('updates the preview title and count immediately but writes to Swagger only on confirmation', async () => {
    const spec = edited + addedTag
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    await click('.row-action button')
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 1 change')
    expect(document.querySelectorAll('.row-action button')).toHaveLength(1)
    expect(document.querySelector('.right-column')?.textContent).toContain('warehouse')
    expect(document.querySelector('[data-testid="discard-changes"]')).toHaveProperty('disabled', true)
    expect(window.diagram).toMatchObject({ title: 'Sales', code: spec })
    await click('[data-testid="confirm-changes"]')
    expect(window.diagram).toMatchObject({ title: 'Orders', code: original + addedTag })
    expect(await loadDraft(scope)).toMatchObject({ title: 'Orders', code: original + addedTag })
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 1 change')
    await click('.row-action button')
    await click('[data-testid="confirm-changes"]')
    expect(status()).toBe('No changes')
    expect(document.querySelector('.code-diff-dialog')).toBeNull()
    expect(window.specContent).toBe(original)
    expect(await loadDraft(scope)).toBeFalsy()
    expect(save).not.toHaveBeenCalled()
  })

  it('reverts just one line within a YAML block, then restores the remaining block in one click', async () => {
    const spec = original + '\n# first\n# second\n# third'
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    expect(document.querySelectorAll('.row-action button')).toHaveLength(1)
    expect(document.querySelector('.row-action button')?.textContent).toBe('Revert 3 lines')
    const middle = document.querySelector('.right-column [data-diff-row="5"] code')!
    middle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    middle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    await nextTick()
    await click('.row-action button')
    expect(document.querySelector('.right-column')?.textContent).not.toContain('# second')
    expect(document.querySelector('.row-action button')?.textContent).toBe('Revert 2 lines')
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 1 change')
    expect(window.specContent).toBe(spec)
    await click('[data-testid="confirm-changes"]')
    expect(window.specContent).toBe(original + '\n# first\n# third')
    expect(document.querySelector('.row-action button')?.textContent).toBe('Revert 2 lines')
    await click('.row-action button')
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 0 changes')
    expect(document.querySelectorAll('.added-row, .removed-row, .row-action, .pending-lines')).toHaveLength(0)
    expect(window.specContent).toBe(original + '\n# first\n# third')
    await click('[data-testid="confirm-changes"]')
    expect(window.specContent).toBe(original)
    expect(await loadDraft(scope)).toBeFalsy()
    expect(save).not.toHaveBeenCalled()
  })

  it('reverts a title and a separate YAML block in one confirmation', async () => {
    const spec = edited + addedTag
    await act(async () => { change(spec) })
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    await click('.row-action button', 1)
    expect(document.querySelector('.right-column')?.textContent).not.toContain('warehouse')
    expect(document.querySelector('.context')?.textContent).toBe('Sales · OpenAPI · 1 change')
    await click('.row-action button')
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 0 changes')
    expect(document.querySelector('.right-column')?.textContent).toContain('retain this comment')
    expect(window.specContent).toBe(spec)
    await click('[data-testid="confirm-changes"]')
    expect(window.specContent).toBe(original)
    expect(window.diagram.title).toBe('Orders')
    expect(save).not.toHaveBeenCalled()
  })

  it('discards OpenAPI as a single document after confirmation only', async () => {
    await act(async () => { change(edited) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('[data-testid="discard-changes"]')
    expect(document.querySelector('dialog input')).toBeNull()
    expect(document.activeElement?.textContent).toBe('Keep editing')
    await click('dialog button')
    expect(window.specContent).toBe(edited)
    await click('[data-testid="discard-changes"]')
    await click('[data-testid="discard-confirm"]')
    expect(window.diagram).toMatchObject({ title: 'Orders', code: original })
    expect(await loadDraft(scope)).toBeFalsy()
    expect(status()).toBe('No changes')
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps the original baseline and the restored draft after closing review', async () => {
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
    await click('.close-button')
    expect(window.diagram).toMatchObject({ id: 'openapi-test', title: 'Sales', code: edited })
    expect(status()).toContain('1 change')
    expect(await loadDraft(scope)).toMatchObject({ code: edited, title: 'Sales' })
    expect(save).not.toHaveBeenCalled()
    endEditJourney('cancelled')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_authoring_ended', expect.objectContaining({
      journey_id: journey, diff_review_used: true, diff_discarded: false, authoring_outcome: 'cancelled',
    }))
  })

  it('sends review counts with Publish and advances the baseline only after success', async () => {
    await act(async () => { change(edited) })
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-busy="false"]')
    expect(save).toHaveBeenCalledWith({ diff_change_count: 1, diff_tab_count: 1, diff_reviewed: true })
    await act(async () => { EventBus.$emit('save-error', new Error('retry')) })
    expect(status()).toContain('1 change')
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-busy="false"]')
    await act(async () => { EventBus.$emit('saved', 'openapi-test') })
    expect(status()).toBe('No changes')
  })
})
