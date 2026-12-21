import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { view } from '@forge/bridge'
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
const undoChange = '[data-testid="undo-change"]'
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
const native = { showModal: dialog.showModal, close: dialog.close }
let closeEditor: () => void | Promise<void>
beforeAll(() => {
  vi.spyOn(view, 'onClose').mockImplementation(async handler => { closeEditor = handler })
})
afterAll(() => {
  vi.mocked(view.onClose).mockRestore()
  Object.assign(dialog, native)
})
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  Object.assign(store.state.diagram, saved, edits, { id: 'review-test', isNew: false })
  store.commit('setPublishBlock', null)
  EventBus.$on('save', save)
  Object.assign(dialog, { showModal: vi.fn(), close: vi.fn() })
})
afterEach(() => {
  vi.useRealTimers()
  EventBus.$off('save', save)
  document.body.innerHTML = ''
})

describe('document review from the editor header', () => {
  it('undoes and redoes the middle Mermaid block within the same review', async () => {
    await start()
    expect(status()).toBe('6 changes in 4 tabs · Review')
    await click('.review-entry')
    const rightPane = '[data-testid="code-diff-right-pane"]'
    expect(document.querySelectorAll(`${rightPane} ${undoChange}`)).toHaveLength(3)
    await click(`${rightPane} ${undoChange}`, 1)
    const mermaidCode = 'a\n2\n3\n4\nc'
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits, mermaidCode })
    expect(status()).toBe('5 changes in 4 tabs · Review')
    expect(document.querySelectorAll(`${rightPane} ${undoChange}`)).toHaveLength(2)
    expect(await loadDraft(scope)).toMatchObject({ code: mermaidCode, buffers: {
      mermaid: mermaidCode, sequence: 'B', plantuml: 'Q', markdown: 'Updated',
    } })
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_change_undone', expect.objectContaining({
      diff_review_type: 'mermaid', diff_change_index: 2, diff_remaining_count: 5,
    }))

    expect(document.querySelector('[data-testid="redo-change"]')?.textContent).toBe('Redo')
    await click('[data-testid="redo-change"]')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    expect(status()).toBe('6 changes in 4 tabs · Review')
    expect(document.querySelectorAll(`${rightPane} ${undoChange}`)).toHaveLength(3)
    expect(await loadDraft(scope)).toMatchObject({ code: edits.mermaidCode })
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_change_reapplied', expect.objectContaining({
      diff_action: 'reapply', diff_review_type: 'mermaid', diff_change_index: 2, diff_remaining_count: 6,
    }))
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.some(([event]) => event.startsWith('diff_discard_'))).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('closes review on the last undo without retaining or recreating a recovery copy', async () => {
    Object.assign(store.state.diagram, saved)
    await start()
    const code = 'a\n2\n3\n4\n5'
    vi.useFakeTimers()
    store.commit('updateMermaidCode', code)
    await nextTick()
    await vi.advanceTimersByTimeAsync(500)
    expect(await loadDraft(scope)).toMatchObject({ code })
    await click('.review-entry')
    await click(undoChange)
    expect(status()).toBe('No changes')
    expect(document.querySelector('.code-diff-overlay')).toBeNull()
    expect(snapshot(store.state.diagram)).toEqual(saved)
    expect(await loadDraft(scope)).toBeNull()

    await closeEditor()
    await vi.runAllTimersAsync()
    expect(await loadDraft(scope)).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps review selection local, confirms scope, and replaces the draft without publishing', async () => {
    await start()
    expect(status()).toBe('6 changes in 4 tabs · Review')
    await click('.review-entry')
    expect(document.querySelector('.review-tabs [aria-pressed=true]')?.textContent).toContain('Mermaid')
    await click('.review-tabs button:last-child')
    expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid)
    await click('.review-tabs button:nth-child(2)')
    await click('.discard-action')
    await click('dialog button[autofocus]')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
    await click('.discard-action')
    await click('.danger')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits, mermaidCode: saved.mermaidCode })
    expect(await loadDraft(scope)).toMatchObject({ code: saved.mermaidCode, buffers: {
      mermaid: saved.mermaidCode, sequence: 'B', plantuml: 'Q', markdown: 'Updated',
    } })
    await vi.waitFor(() => expect(status()).toBe('3 changes in 3 tabs · Review'))
    await click('.review-entry')
    await click('.discard-action')
    await click('dialog input[value=all]')
    await click('.danger')
    expect(status()).toBe('No changes')
    expect(snapshot(store.state.diagram)).toEqual(saved)
    expect(await loadDraft(scope)).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diff_discard_succeeded', expect.objectContaining({
      diff_discard_scope: 'all', diff_remaining_count: 0,
    }))
  })

  it('moves the comparison baseline only after the existing publish path succeeds', async () => {
    await start()
    await click('.review-entry')
    await click('.apply-button')
    expect(save).toHaveBeenCalledTimes(1)
    EventBus.$emit('publish-committing', 'review-test')
    EventBus.$emit('publish-commit-failed', new Error('failed'))
    EventBus.$emit('save-error', new Error('failed'))
    await nextTick()
    expect(status()).toContain('6 changes')
    await click('.review-entry')
    await click('.apply-button')
    store.commit('updateCode2', 'late edit')
    EventBus.$emit('saved', 'review-test')
    await nextTick()
    expect(status()).toBe('1 change · Review')
    await click('.review-entry')
    expect(document.querySelector('.code-pane')?.textContent).toContain('B')
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('uses the loaded version when a draft is restored and cancels an outstanding autosave', async () => {
    Object.assign(store.state.diagram, saved)
    await start()
    EventBus.$emit('draft-restore', { scope, draft: { title: saved.title, code: 'restored', savedAt: Date.now() } })
    await vi.waitFor(() => expect(status()).toBe('1 change · Review'))
    await click('.review-entry')
    await click('.discard-action')
    await click('.danger')
    expect(status()).toBe('No changes')
    expect(store.state.diagram.mermaidCode).toBe(saved.mermaidCode)
    await new Promise(resolve => setTimeout(resolve, 525))
    expect(await loadDraft(scope)).toBeNull()
  })

  it('keeps a reviewed title even when the only source edit is discarded', async () => {
    Object.assign(store.state.diagram, saved, { title: 'New name', mermaidCode: 'changed' })
    await start()
    await click('.review-entry')
    await click('.discard-action')
    await click('.danger')
    expect(store.state.diagram.title).toBe('New name')
    expect(await loadDraft(scope)).toMatchObject({ keepTitle: true, title: 'New name', code: saved.mermaidCode })
    await vi.waitFor(() => expect(status()).toBe('1 change · Review'))
    await click('.review-entry')
    expect(document.querySelector('.right-column')?.textContent).toContain('Title: New name')
    await click('.discard-action')
    await click('.danger')
    expect(await loadDraft(scope)).toBeNull()
    expect(store.state.diagram.title).toBe('Orders')
  })

  it('protects a different window’s newer recovery copy', async () => {
    await start()
    await click('.review-entry')
    await click('.discard-action')
    const key = 'zenuml.draft.' + getCachedCloudId() + '.' + scope
    localStorage.setItem(key, 'other window')
    await click('.danger')
    expect(document.querySelector('dialog [role=alert]')?.textContent).toContain('Your edits are still here')
    expect(localStorage.getItem(key)).toBe('other window')
    expect(snapshot(store.state.diagram)).toEqual({ ...saved, ...edits })
  })

  it('keeps a copy pending sync reviewable without offering discard', async () => {
    await start({ pendingSync: true })
    await click('.review-entry')
    expect(document.querySelector('.discard-action')).toBeNull()
    expect(document.querySelector('.review-info')?.textContent).toContain('pending sync')
  })

  it('closes a stale confirmation if another tool changes the document', async () => {
    await start()
    await click('.review-entry')
    await click('.discard-action')
    store.commit('updateMermaidCode', 'another edit')
    await nextTick()
    expect(document.querySelector('dialog')).toBeNull()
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
    expect(document.querySelector('.apply-button')?.hasAttribute('disabled')).toBe(true)
    await click('.discard-action')
    expect(document.querySelector('dialog h2')?.textContent).toBe('Discard all changes?')
    await click('.danger')
    expect(status()).toBe('No changes')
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
