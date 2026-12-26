import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Header from '@/components/Header/Header.vue'
import EventBus from '@/EventBus'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { startEditJourney, endEditJourney } from '@/utils/journeyTracking'
import { loadDraft, saveDraft, clearDraft } from '@/utils/draftStore'
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram'
import store from '@/model/store2'
import { extractOpenApiTitle } from '@/model/OpenApi/OpenApiEditorState'

vi.mock('@/apis/aiTitleFeatureFlag', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>(),
  isAiChatEnabled: async () => false,
  isLocalFirstSyncEnabled: async () => false,
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: () => () => {} }))

const original = '# retain this comment\nopenapi: 3.0.3\ninfo: { title: Orders, version: 1 }\npaths: {}'
const edited = original.replace('Orders', 'Sales')
const addedTag = '\ntags: [{ name: warehouse }]'
const scope = 'edit:openapi-test'
const save = vi.fn()
const status = () => document.querySelector('.document-status')?.textContent
const change = (code: string) => {
  window.specContent = code
  store.commit('updateCode2', code)
  store.commit('updateTitle', extractOpenApiTitle(code) ?? '')
  return nextTick()
}
const click = async (selector: string, index = 0) => {
  const button = document.querySelectorAll<HTMLButtonElement>(selector)[index]
  expect(button, selector).toBeTruthy()
  button!.click()
  await nextTick()
}

describe('OpenAPI saved-document review', () => {
  let header: VueWrapper
  let previous: typeof store.state.diagram
  let globals: Pick<Window, 'editor' | 'specContent'>

  const dialog = HTMLDialogElement.prototype
  const nativeDialog = { showModal: dialog.showModal, close: dialog.close }
  afterAll(() => Object.assign(dialog, nativeDialog))
  beforeEach(async () => {
    Object.assign(dialog, { showModal: vi.fn(), close: vi.fn() })
    vi.clearAllMocks()
    previous = store.state.diagram
    globals = { editor: window.editor, specContent: window.specContent }
    const initial = { code: original, title: 'Orders' }
    store.state.diagram = { ...NULL_DIAGRAM, ...initial, id: 'openapi-test', diagramType: DiagramType.OpenApi }
    window.specContent = original
    window.editor = { specActions: { updateSpec: change } }
    await clearDraft(scope)
    header = mount(Header, {
      attachTo: document.body,
      global: { plugins: [store], stubs: { OpenApiTitleInput: true } },
      props: { openApi: { initial, isNew: false, saveAndExit: save } },
    })
    await flushPromises()
  })

  afterEach(async () => {
    endEditJourney('cancelled')
    header.unmount()
    Object.assign(window, globals)
    store.state.diagram = previous
    await clearDraft(scope)
  })

  it('keeps the YAML source, comments and derived title untouched when closing a pending review', async () => {
    const spec = edited + addedTag
    await change(spec)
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
    expect(store.state.diagram).toMatchObject({ title: 'Sales', code: spec })
    expect(status()).toContain('2 changes')
    expect(save).not.toHaveBeenCalled()
  })

  it('updates the preview title and count immediately but writes to Swagger only on confirmation', async () => {
    const spec = edited + addedTag
    await change(spec)
    await vi.waitFor(() => expect(status()).toContain('2 changes'))
    await click('.review-entry')
    await click('.row-action button')
    expect(document.querySelector('.context')?.textContent).toBe('Orders · OpenAPI · 1 change')
    expect(document.querySelectorAll('.row-action button')).toHaveLength(1)
    expect(document.querySelector('.right-column')?.textContent).toContain('warehouse')
    expect(document.querySelector('[data-testid="discard-changes"]')).toHaveProperty('disabled', true)
    expect(store.state.diagram).toMatchObject({ title: 'Sales', code: spec })
    await click('[data-testid="confirm-changes"]')
    expect(store.state.diagram).toMatchObject({ title: 'Orders', code: original + addedTag })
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
    await change(spec)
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
    await change(spec)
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
    expect(store.state.diagram.title).toBe('Orders')
    expect(save).not.toHaveBeenCalled()
  })

  it('discards OpenAPI as a single document after confirmation only', async () => {
    await change(edited)
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('[data-testid="discard-changes"]')
    expect(document.querySelector('dialog input')).toBeNull()
    expect(document.activeElement?.textContent).toBe('Keep editing')
    await click('dialog button')
    expect(window.specContent).toBe(edited)
    await click('[data-testid="discard-changes"]')
    await click('[data-testid="discard-confirm"]')
    expect(store.state.diagram).toMatchObject({ title: 'Orders', code: original })
    expect(await loadDraft(scope)).toBeFalsy()
    expect(status()).toBe('No changes')
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps the original baseline and the restored draft after closing review', async () => {
    const journey = startEditJourney('api', 'dialog', { macroType: 'openapi', operationMode: 'edit' })
    expect(status()).toBe('No changes')
    const draft = { code: edited, title: 'Sales', savedAt: Date.now() }
    await saveDraft(scope, draft)
    EventBus.$emit('draft-restore', { scope, draft })
    await nextTick()
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    expect(document.querySelector('.review-tabs')).toBeNull()
    expect(document.querySelector('[data-testid="code-diff-left-pane"]')?.textContent).toContain('Orders')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_review_opened', expect.objectContaining({
      macro_type: 'openapi', diff_review_type: 'openapi', diff_change_count: 1, journey_id: journey,
    }))
    await click('.close-button')
    expect(store.state.diagram).toMatchObject({ id: 'openapi-test', title: 'Sales', code: edited })
    expect(status()).toContain('1 change')
    expect(await loadDraft(scope)).toMatchObject({ code: edited, title: 'Sales' })
    expect(save).not.toHaveBeenCalled()
    endEditJourney('cancelled')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_authoring_ended', expect.objectContaining({
      journey_id: journey, diff_review_used: true, diff_discarded: false, authoring_outcome: 'cancelled',
    }))
  })

  it('sends review counts with Publish and advances the baseline only after success', async () => {
    await change(edited)
    await vi.waitFor(() => expect(status()).toContain('1 change'))
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-label="Publish"][aria-busy="false"]')
    expect(save).toHaveBeenCalledWith({ diff_change_count: 1, diff_tab_count: 1, diff_reviewed: true })
    EventBus.$emit('save-error', new Error('retry'))
    await nextTick()
    expect(status()).toContain('1 change')
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-label="Publish"][aria-busy="false"]')
    EventBus.$emit('saved', 'openapi-test')
    await nextTick()
    expect(status()).toBe('No changes')
  })
})
