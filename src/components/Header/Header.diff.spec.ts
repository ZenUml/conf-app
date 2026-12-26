import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import Header from './Header.vue'
import EventBus from '@/EventBus'
import { DiagramType } from '@/model/Diagram/Diagram'
import store from '@/model/store2'
import { getCachedCloudId, loadDraft } from '@/utils/draftStore'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { snapshot } from '@/features/diffViewer/document'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/apis/aiTitleFeatureFlag', async (original) => ({
  ...await original<typeof import('@/apis/aiTitleFeatureFlag')>(),
  isLocalFirstSyncEnabled: vi.fn(async () => false),
  isAiChatEnabled: vi.fn(async () => false),
}))

const saved = {
  title: 'Orders', diagramType: DiagramType.Mermaid, code: 'A', mermaidCode: '1\n2\n3\n4\n5',
  plantUmlCode: 'P', markdownCode: '# Orders',
}
const edits = { code: 'B', mermaidCode: 'a\n2\nb\n4\nc', plantUmlCode: 'Q', markdownCode: 'Updated' }
const save = vi.fn()
const scope = 'edit:review-test'
const undoLine = (index: number) => `[data-testid="review-undo-${index}"]`
const confirmChanges = '[data-testid="confirm-changes"]'
const discard = '[data-testid="discard-changes"]'
const confirmDiscard = '[data-testid="discard-confirm"]'
const status = () => document.querySelector('.document-status')?.textContent?.trim()
async function click(selector: string, index = 0) {
  const el = document.querySelectorAll<HTMLElement>(selector)[index]
  expect(el, selector).toBeTruthy()
  el!.click()
  await nextTick()
}
async function start(props = {}) {
  mount(Header, { attachTo: document.body, props: { savedDiagram: saved, ...props }, global: { plugins: [store] } })
  await flushPromises()
}

enableAutoUnmount(afterEach)
const dialog = HTMLDialogElement.prototype
const nativeDialog = { showModal: dialog.showModal, close: dialog.close }
afterAll(() => Object.assign(dialog, nativeDialog))
beforeEach(() => {
  Object.assign(dialog, { showModal: vi.fn(), close: vi.fn() })
  vi.clearAllMocks()
  localStorage.clear()
  Object.assign(store.state.diagram, saved, edits, { id: 'review-test', isNew: false })
  store.commit('setPublishBlock', null)
  EventBus.$on('save', save)
})
afterEach(() => {
  vi.useRealTimers()
  EventBus.$off('save', save)
  document.body.innerHTML = ''
})

describe('document review from the editor header', () => {
  it('keeps the four source counts and selection local to the review dialog', async () => {
    await start()
    expect(status()).toBe('6 changes in 4 tabs · Review')
    await click('.review-entry')
    const review = document.querySelector('.code-diff-overlay.read-only')!
    const tabs = [...review.querySelectorAll<HTMLElement>('[role=tab]')]
    expect(tabs.map(t => t.getAttribute('aria-label'))).toEqual(['Sequence 1', 'Mermaid 3', 'PlantUML 1', 'Markdown 1'])
    expect(review.querySelector('[aria-selected=true]')?.textContent).toContain('Mermaid')
    expect(review.querySelector(confirmChanges)).toBeNull()
    expect(review.querySelector('button[aria-label="Publish"]')).toBeNull()
    expect(review.querySelectorAll('.added-row')).toHaveLength(3)
    await click('.review-tabs button:last-child')
    expect(review.querySelector('.right-column')?.textContent).toContain('Updated')
    expect(review.querySelector('.code-pane')?.textContent).toContain('# Orders')
    tabs[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(document.activeElement).toBe(tabs[0])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_review_navigated', expect.objectContaining({
      diff_navigation: 'tab_switch', diff_review_type: 'sequence', diff_change_count: 6,
    }))
    await click('.close-button')
    expect(document.activeElement).toBe(document.querySelector('.review-entry'))
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    expect(status()).toBe('6 changes in 4 tabs · Review')
    expect(save).not.toHaveBeenCalled()
  })

  it('ignores a type-only change, including automatic Markdown seeding, until the source is edited', async () => {
    const original = { ...saved, markdownCode: undefined }
    Object.assign(store.state.diagram, original)
    await start({ savedDiagram: original })
    await click('.notch [aria-label="Markdown"]')
    const seed = store.state.diagram.markdownCode
    expect(seed).toContain(saved.mermaidCode)
    expect(status()).toBe('No changes')
    await click('.notch [aria-label="PlantUML"]')
    expect(status()).toBe('No changes')
    store.commit('updateMarkdownCode', seed + 'Note')
    await vi.waitFor(() => expect(status()).toBe('1 change · Review'))
    await click('.review-entry')
    expect(document.querySelector('.review-tabs')).toBeNull()
    expect(document.querySelector('.context')?.textContent).toContain('Markdown · 1 change')
    await click('.close-button')
    store.commit('updateMarkdownCode', seed)
    await nextTick()
    expect(status()).toBe('No changes')
  })

  it('keeps the same review when switching the displayed type with existing edits', async () => {
    Object.assign(store.state.diagram, saved, { mermaidCode: 'Only edit' })
    await start()
    await click('.notch [aria-label="Sequence"]')
    expect(status()).toBe('1 change · Review')
    await click('.review-entry')
    expect(document.querySelector('.dialog-header')?.textContent).toContain('Orders · Mermaid · 1 change')
    expect(document.querySelector('.review-tabs')).toBeNull()
    expect(document.querySelector('.title-comparison')).toBeNull()
    expect(document.querySelector(confirmChanges)).toBeNull()
    document.querySelector('.close-button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.querySelector('.code-diff-overlay')).toBeNull()
    expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence)
    expect(store.state.diagram.mermaidCode).toBe('Only edit')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_review_closed', expect.objectContaining({
      diff_close_source: 'escape', diff_change_count: 1, diff_reviewed: true,
    }))
  })

  it.each([false, true])('shows the title once without a Document tab (with sources = %s)', async withSources => {
    Object.assign(store.state.diagram, saved, withSources ? edits : {}, { title: 'New name' })
    await start()
    expect(status()).toBe(withSources ? '7 changes · Review' : '1 change · Review')
    await click('.review-entry')
    expect(document.querySelectorAll('.review-tabs button')).toHaveLength(withSources ? 4 : 0)
    expect(document.querySelectorAll('.code-pane')).toHaveLength(withSources ? 2 : 0)
    expect(!!document.querySelector('.code-diff-dialog.compact')).toBe(!withSources)
    expect(document.querySelector('.title-comparison')?.textContent).toContain('Title: Orders')
    expect(document.querySelector('.title-comparison')?.textContent).toContain('Title: New name')
    expect(document.querySelector('.code-diff-overlay')?.textContent).not.toContain('Displayed type')
  })

  it('realigns a range immediately and applies further reverts against the new row numbers across tabs', async () => {
    const current = '1\nA\nB\nC\nD\nE\nF\n2\nchanged\n4\n5'
    Object.assign(store.state.diagram, saved, { mermaidCode: current, code: 'other' })
    await start()
    await click('.review-entry')
    const pane = document.querySelector('.right-column')!
    const row = (index: number) => pane.querySelector<HTMLElement>(`[data-diff-row="${index}"]`)!
    const pointer = async (index: number, type: string) => {
      row(index).dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true }))
      await nextTick()
    }
    const escape = async () => {
      pane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await nextTick()
    }
    expect(pane.querySelectorAll('.row-action')).toHaveLength(2)
    expect(row(1).textContent).toContain('Revert 6 lines')
    await pointer(5, 'pointerdown')
    await pointer(3, 'pointerover')
    await pointer(3, 'pointerup')
    expect(document.querySelector('.selected-lines')?.textContent).toContain('Lines 4–6 selected')
    expect(row(3).textContent).toContain('Revert 3 lines')
    expect(document.querySelector(confirmChanges)).toBeNull()
    await click(undoLine(3))
    expect(pane.querySelectorAll('.pending-removal, .pending-row, [aria-pressed]')).toHaveLength(0)
    expect(row(3).querySelector('code')?.textContent).toBe('F')
    expect(row(5).querySelector('code')?.textContent).toBe('changed')
    expect(row(1).textContent).toContain('Revert 3 lines')
    expect(document.querySelector('.context')?.textContent).toContain('3 changes in 2 tabs')
    await pointer(5, 'pointerdown')
    await escape()
    expect(document.querySelector('.selected-lines')).toBeNull()
    expect(document.querySelector(confirmChanges)).toBeTruthy()
    await click(undoLine(5))
    expect(row(5).querySelector('code')?.textContent).toBe('3')
    expect(document.querySelector('.context')?.textContent).toContain('2 changes in 2 tabs')
    await click('.review-tabs [aria-label="Sequence 1"]')
    await click(undoLine(0))
    expect(document.querySelector('.review-tabs [aria-selected=true]')?.getAttribute('aria-label')).toBe('Sequence 0')
    expect(pane.querySelector('code')?.textContent).toBe(saved.code)
    expect(pane.querySelector('.row-action')).toBeNull()
    await click('.review-tabs [aria-label="Mermaid 1"]')
    expect(pane.querySelectorAll('.row-action')).toHaveLength(1)
    expect(store.state.diagram.mermaidCode).toBe(current)
    await click(confirmChanges)
    expect(store.state.diagram.mermaidCode).toBe('1\nA\nB\nF\n2\n3\n4\n5')
    expect(store.state.diagram.code).toBe(saved.code)
    expect(row(1).textContent).toContain('Revert 3 lines')
    expect(status()).toBe('1 change · Review')
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps Mermaid at zero during review and drops the restored tab only after confirmation', async () => {
    Object.assign(store.state.diagram, saved, { code: 'B', mermaidCode: '1\n2\nchanged\n4\n5', plantUmlCode: 'Q' })
    await start()
    await click('.review-entry')
    await click(undoLine(2))
    expect(document.querySelector('.context')?.textContent).toContain('2 changes in 2 tabs')
    expect(document.querySelector('.review-tabs [aria-selected=true]')?.getAttribute('aria-label')).toBe('Mermaid 0')
    expect(document.querySelectorAll('.review-tabs button')).toHaveLength(3)
    expect(document.querySelectorAll('.added-row, .removed-row, .row-action, .pending-lines')).toHaveLength(0)
    expect(document.querySelectorAll('.right-column code')).toHaveLength(5)
    expect(document.querySelector(discard)).toHaveProperty('disabled', true)
    expect(status()).toBe('3 changes in 3 tabs · Review')
    document.querySelector('.code-diff-overlay')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.querySelector('.code-diff-dialog')).toBeNull()
    expect(status()).toBe('3 changes in 3 tabs · Review')
    await click('.review-entry')
    expect(document.querySelector(confirmChanges)).toBeNull()
    await click(undoLine(2))
    await click(confirmChanges)
    expect(document.querySelector('.code-diff-dialog')).toBeNull()
    expect(status()).toBe('2 changes in 2 tabs · Review')
    expect(store.state.diagram.mermaidCode).toBe(saved.mermaidCode)
    await click('.review-entry')
    expect(document.querySelectorAll('.review-tabs button')).toHaveLength(2)
    expect(document.querySelector('.review-tabs')?.textContent).not.toContain('Mermaid')
  })

  it('commits selected rows together across tabs and updates the recovery copy', async () => {
    await start()
    await click('.review-entry')
    await click(undoLine(0))
    await click('.review-tabs [aria-label="Sequence 1"]')
    await click(undoLine(0))
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    expect(status()).toBe('6 changes in 4 tabs · Review')
    expect(document.querySelectorAll(confirmChanges)).toHaveLength(1)
    await click(confirmChanges)
    expect(snapshot(store.state.diagram)).toEqual({
      ...saved, ...edits, code: saved.code, mermaidCode: '1\n2\nb\n4\nc',
    })
    expect(await loadDraft(scope)).toMatchObject({ buffers: { sequence: saved.code, mermaid: '1\n2\nb\n4\nc' } })
    expect(save).not.toHaveBeenCalled()
  })

  it('discards only the selected diagram by default and protects a title-only recovery copy', async () => {
    const edited = { ...saved, diagramType: DiagramType.Sequence, title: 'New name', mermaidCode: 'changed' }
    Object.assign(store.state.diagram, edited)
    await start()
    await click('.review-entry')
    await click(discard)
    await click(confirmDiscard)
    expect(snapshot(store.state.diagram)).toEqual({ ...edited, mermaidCode: saved.mermaidCode })
    expect(await loadDraft(scope)).toMatchObject({ title: 'New name', keepTitle: true })
    await vi.waitFor(() => expect(status()).toBe('1 change · Review'))
    if (!document.querySelector(discard)) await click('.review-entry')
    await click(discard)
    await click(confirmDiscard)
    expect(store.state.diagram.title).toBe(saved.title)
    expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence)
    expect(await loadDraft(scope)).toBeNull()
    await vi.waitFor(() => expect(status()).toBe('No changes'))
    expect(save).not.toHaveBeenCalled()
  })

  it('restores all four sources only when the all-tabs scope is confirmed', async () => {
    await start()
    await click('.review-entry')
    await click(discard)
    const current = document.querySelector<HTMLInputElement>('input[value="current_type"]')
    expect(current?.checked).toBe(true)
    await click('input[value="all"]')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    await click(confirmDiscard)
    expect(snapshot(store.state.diagram)).toEqual(saved)
    expect(await loadDraft(scope)).toBeNull()
    await vi.waitFor(() => expect(status()).toBe('No changes'))
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps another window’s recovery copy when confirming staged changes', async () => {
    await start()
    await click('.review-entry')
    await click(undoLine(0))
    const key = 'zenuml.draft.' + getCachedCloudId() + '.' + scope
    localStorage.setItem(key, 'other window')
    await click(confirmChanges)
    expect(localStorage.getItem(key)).toBe('other window')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    expect(document.querySelector(confirmChanges)).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
  })

  it('moves the comparison baseline only after the existing publish path succeeds', async () => {
    await start()
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-label="Publish"]')
    expect(save).toHaveBeenCalledTimes(1)
    EventBus.$emit('publish-committing', 'review-test')
    EventBus.$emit('publish-commit-failed', new Error('failed'))
    EventBus.$emit('save-error', new Error('failed'))
    await nextTick()
    expect(status()).toContain('6 changes')
    await click('.review-entry')
    await click('.close-button')
    await click('button[aria-label="Publish"]')
    store.commit('updateCode2', 'late edit')
    EventBus.$emit('saved', 'review-test')
    await nextTick()
    expect(status()).toBe('1 change · Review')
    await click('.review-entry')
    expect(document.querySelector('.code-pane')?.textContent).toContain('B')
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('compares a restored draft with the saved version and leaves the recovery copy alone', async () => {
    Object.assign(store.state.diagram, saved)
    await start()
    EventBus.$emit('draft-restore', { scope, draft: { title: saved.title, code: 'restored', savedAt: Date.now() } })
    await vi.waitFor(() => expect(status()).toBe('1 change · Review'))
    await vi.waitFor(async () => expect(await loadDraft(scope)).toMatchObject({ code: 'restored' }))
    await click('.review-entry')
    expect(document.querySelector('.code-pane')?.textContent).toContain('1')
    expect(document.querySelector('.right-column')?.textContent).toContain('restored')
    const key = 'zenuml.draft.' + getCachedCloudId() + '.' + scope
    localStorage.setItem(key, 'other window')
    await click('.close-button')
    expect(localStorage.getItem(key)).toBe('other window')
    expect(store.state.diagram.mermaidCode).toBe('restored')
  })

  it('keeps a copy pending sync reviewable without offering discard', async () => {
    await start({ pendingSync: true })
    await click('.review-entry')
    expect(document.querySelector<HTMLButtonElement>(discard)?.disabled ?? true).toBe(true)
    expect(document.querySelector<HTMLButtonElement>(undoLine(0))?.disabled ?? true).toBe(true)
    expect(document.querySelector('.review-info')?.textContent).toContain('pending sync')
  })

  it('closes a stale review if another tool changes the document', async () => {
    await start()
    await click('.review-entry')
    store.commit('updateMermaidCode', 'another edit')
    await nextTick()
    expect(document.querySelector('.code-diff-overlay')).toBeNull()
    expect(store.state.diagram.mermaidCode).toBe('another edit')
    expect(save).not.toHaveBeenCalled()
  })

  it('shows both sources with no numeric estimate and respects publish restrictions', async () => {
    Object.assign(store.state.diagram, saved, { mermaidCode: 'text\n'.repeat(8100) })
    store.commit('setPublishBlock', 'cross-page')
    await start()
    expect(status()).toBe('Changes detected · Review')
    await click('.review-entry')
    expect(document.querySelectorAll('.raw-comparison pre')).toHaveLength(2)
    expect(document.querySelector('.raw-comparison pre')?.textContent).toBe(saved.mermaidCode)
    expect(document.querySelector(confirmChanges)).toBeNull()
    await click('.close-button')
    expect(status()).toBe('Changes detected · Review')
    expect(save).not.toHaveBeenCalled()
  })

  it.each([[true, 'New diagram'], [false, 'Changes unavailable']] as const)(
    'hides destructive actions without a reliable saved version (new = %s)', async (isNew, label) => {
      store.state.diagram.isNew = isNew
      await start({ savedDiagram: null })
      expect(status()).toBe(label)
      expect(document.querySelector('.review-entry')).toBeNull()
    },
  )
})
