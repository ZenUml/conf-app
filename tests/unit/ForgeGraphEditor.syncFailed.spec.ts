import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import EventBus from '@/EventBus'
import { flushDraftForSaveFailure } from '@/utils/draftStore'
import { resetSyncFailedLine, SYNC_FAILED_LINE } from '@/utils/syncFailedLine'

vi.mock('@/components/DrawIoExtension/DrawIoExtension.vue', () => ({ default: { name: 'DrawIoExtension', template: '<div />' } }))
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLocalFirstSyncEnabled: vi.fn(async () => false) }))
vi.mock('@/model/globals/forgeGlobal', () => ({ getView: vi.fn(), getContext: vi.fn(), isInserting: vi.fn() }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: vi.fn(() => vi.fn()) }))
vi.mock('@/utils/draftStore', () => ({
  makeDebouncedDraftSaver: vi.fn(() => ({ save: vi.fn(), flush: vi.fn(), cancel: vi.fn() })),
  decideDraftOnOpen: vi.fn((_d: any, i: any) => ({ action: i?.differs ? 'offer' : 'discard', conflict: false })),
  setDraftBaseVersion: vi.fn(),
  onDraftWriteFailed: vi.fn(),
  resetDraftWriteFailureNotice: vi.fn(),
  setLocalFirstDraftRules: vi.fn(),
  loadDraft: vi.fn(async () => null),
  clearDraft: vi.fn(),
  primeCloudId: vi.fn(async () => 'cloud'),
  getCachedCloudId: vi.fn(() => 'cloud'),
  getCachedSavedVersionUpdatedAt: vi.fn(() => null),
  saveDraftSync: vi.fn(),
  clearDraftSync: vi.fn(),
  isDraftNewerThanSaved: vi.fn(() => false),
  newDraftScope: vi.fn((kind: string) => `new:${kind}:page:p1`),
  flushDraftForSaveFailure: vi.fn(() => true),
}))
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $off: vi.fn(), $emit: vi.fn() } }))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/composables/useAutoTitle', () => ({ notifyAiTitleSaved: vi.fn() }))

import ForgeGraphEditor from '@/components/DrawIoExtension/ForgeGraphEditor.vue'

const XML = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="Kept" vertex="1"/></root></mxGraphModel></diagram></mxfile>'

function handlerFor(event: string) {
  const call = vi.mocked(EventBus.$on).mock.calls.find((c) => c[0] === event)
  expect(call, `listener for ${event}`).toBeDefined()
  return call![1] as (...args: any[]) => void
}

// Release 2 (owner 2026-12-05): after the automatic retries give up
// (forge-graph-editor.ts emits 'save-failed-transient'), the graph editor
// writes its draft synchronously and only then shows the neutral line.
describe('ForgeGraphEditor — save failed after the retries', () => {
  afterEach(() => {
    resetSyncFailedLine()
    document.body.innerHTML = ''
  })

  function mountEditor() {
    vi.mocked(EventBus.$on).mockClear()
    return mount(ForgeGraphEditor, {
      props: { graphXml: XML, saveGraphAndExit: vi.fn(), doc: { title: 'Lamp' }, customContentId: undefined, graphEditorMode: 'diagram' },
      attachTo: document.body,
    })
  }

  it('flushes the graph draft, then shows the neutral line and clears the overlay', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = mountEditor()
    await flushPromises()
    ;(wrapper.vm as any).publishing = true

    handlerFor('save-failed-transient')()
    await flushPromises()

    expect((wrapper.vm as any).publishing).toBe(false)
    const [scope, draft] = vi.mocked(flushDraftForSaveFailure).mock.calls[0] as any[]
    expect(scope).toBe('new:graph:page:p1:diagram')
    expect(draft.code).toContain('value="Kept"')
    expect([...document.querySelectorAll('[data-testid="toast"]')].map((t) => t.textContent)).toEqual([SYNC_FAILED_LINE])
    wrapper.unmount()
  })

  it('does not claim the changes are kept when the draft write failed', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(false)
    const wrapper = mountEditor()
    await flushPromises()
    handlerFor('save-failed-transient')()
    expect([...document.querySelectorAll('[data-testid="toast"]')].map((t) => t.textContent)).toEqual(['Failed to save. Please try again.'])
    wrapper.unmount()
  })
})
