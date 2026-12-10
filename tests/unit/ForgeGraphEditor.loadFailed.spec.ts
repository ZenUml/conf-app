import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import EventBus from '@/EventBus'
import { flushDraftForSaveFailure, onDraftWriteFailed } from '@/utils/draftStore'
import { isLocalFirstSyncEnabled } from '@/apis/aiTitleFeatureFlag'
import { dismissSaveFailureNotice } from '@/utils/saveFailureNotice'
import { resetSyncFailedLine, SYNC_FAILED_LINE } from '@/utils/syncFailedLine'

vi.mock('@/components/DrawIoExtension/DrawIoExtension.vue', () => ({ default: { name: 'DrawIoExtension', template: '<div />' } }))
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLocalFirstSyncEnabled: vi.fn(async () => false) }))
const h = vi.hoisted(() => ({ close: vi.fn(), reload: vi.fn() }))
vi.mock('@/model/globals/forgeGlobal', () => ({ getView: vi.fn(async () => ({ close: h.close })), getContext: vi.fn(), isInserting: vi.fn() }))
vi.mock('@/utils/loadFailedRetry', async (orig) => ({ ...(await orig<any>()), reloadViewer: h.reload }))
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
import { makeDebouncedDraftSaver } from '@/utils/draftStore'

// Tests run shuffled; an editor left mounted keeps its window 'message'
// listener and would answer another test's DrawIO message.
enableAutoUnmount(afterEach)

// Owner decision 2026-12-10 (Figma Conf App 01.05), extended to the Graph
// editor (Conf App division decision): when the saved diagram could not be
// loaded, the editor says so, and DrawIO opens without its Publish button.
describe('ForgeGraphEditor — the saved diagram could not be loaded', () => {
  afterEach(() => {
    dismissSaveFailureNotice()
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  const notice = () => document.querySelector<HTMLElement>('[data-zenuml-save-failure-notice]')
  const noticeButton = (text: string) =>
    [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === text) as HTMLButtonElement

  function mountEditor(doc: Record<string, unknown>) {
    return mount(ForgeGraphEditor, {
      props: { graphXml: '<mxGraphModel/>', saveGraphAndExit: vi.fn(), doc, customContentId: 'cc-1', graphEditorMode: 'diagram' },
      attachTo: document.body,
    })
  }

  it('shows the 01.05 warning, opens DrawIO without Publish, and keeps no draft', async () => {
    const w = mountEditor({ title: '', loadError: { directFetchStatus: 'not_found', httpStatus: 404 } })
    await flushPromises()
    expect(notice()?.getAttribute('data-kind')).toBe('load-failed')
    const src = w.find('iframe').attributes('src')!
    expect(src).toContain('saveAndExit=0')
    expect(src).toContain('publishClose=0')
    expect(makeDebouncedDraftSaver).not.toHaveBeenCalled()
  })

  // Review F5/F6: DrawIO behind the warning is inert and focus starts on
  // Close editor.
  it('makes DrawIO read-only and focuses Close editor', async () => {
    const w = mountEditor({ title: 'Lamp', loadError: { directFetchStatus: 'other_error', httpStatus: 500 } })
    await flushPromises()
    expect(w.find('iframe').element.closest('[inert]')).not.toBeNull()
    expect(document.activeElement).toBe(noticeButton('Close editor'))
  })

  it('Close editor closes without saving; Try again loads the editor again', async () => {
    mountEditor({ title: '', loadError: { directFetchStatus: 'other_error', httpStatus: 500 } })
    await flushPromises()
    noticeButton('Close editor').click()
    await flushPromises()
    expect(h.close).toHaveBeenCalledTimes(1)
    noticeButton('Try again').click()
    expect(h.reload).toHaveBeenCalledTimes(1)
  })

  // Review F1 (PR #1595): Cmd+S / Ctrl+S inside DrawIO posts {event:'save'}
  // even without a Publish button. In the failed state that message must do
  // nothing: the warning, both buttons and the title stay as they are.
  it("ignores DrawIO's save message (Cmd+S) while the saved diagram could not be loaded", async () => {
    const ensureTitle = vi.fn(async () => {})
    ;(window as any).ensureTitle = ensureTitle
    const doc = { title: 'Lamp', loadError: { directFetchStatus: 'other_error', httpStatus: 500 } }
    const w = mountEditor(doc)
    await flushPromises()
    window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'save', xml: '<mxfile/>' }) }))
    await flushPromises()
    expect(notice()?.getAttribute('data-kind')).toBe('load-failed')
    expect(noticeButton('Close editor')).toBeTruthy()
    expect(noticeButton('Try again')).toBeTruthy()
    expect(ensureTitle).not.toHaveBeenCalled()
    expect(w.props('saveGraphAndExit')).not.toHaveBeenCalled()
    expect(doc.title).toBe('Lamp')
    delete (window as any).ensureTitle
  })

  it('control: a diagram that loaded shows no warning and keeps the Publish button', async () => {
    const w = mountEditor({ title: 'Lamp' })
    await flushPromises()
    expect(notice()).toBeNull()
    const src = w.find('iframe').attributes('src')!
    expect(src).toContain('saveAndExit=1')
    expect(src).toContain('publishClose=1')
  })
})
