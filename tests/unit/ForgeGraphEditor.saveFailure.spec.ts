import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import EventBus from '@/EventBus'
import { flushDraftForSaveFailure } from '@/utils/draftStore'
import { saveAs } from 'file-saver'
import { dismissTransientSaveFailureNotice } from '@/utils/saveFailureNotice'

vi.mock('@/components/DrawIoExtension/DrawIoExtension.vue', () => ({
  default: { name: 'DrawIoExtension', template: '<div />' },
}))
const close = vi.fn()
vi.mock('@/model/globals/forgeGlobal', () => ({ getView: vi.fn(async () => ({ close })), getContext: vi.fn(), isInserting: vi.fn() }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: vi.fn(() => vi.fn()) }))
vi.mock('@/utils/draftStore', () => ({
  makeDebouncedDraftSaver: vi.fn(() => ({ save: vi.fn(), flush: vi.fn(), cancel: vi.fn() })),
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
vi.mock('file-saver', () => ({ saveAs: vi.fn() }))

import ForgeGraphEditor from '@/components/DrawIoExtension/ForgeGraphEditor.vue'

const XML = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="Kept" vertex="1"/></root></mxGraphModel></diagram></mxfile>'

function handlerFor(event: string) {
  const call = vi.mocked(EventBus.$on).mock.calls.find((c) => c[0] === event)
  expect(call, `listener for ${event}`).toBeDefined()
  return call![1] as (...args: any[]) => void
}

// After the automatic retries give up (forge-graph-editor.ts emits
// 'save-failed-transient'), the graph editor writes its draft synchronously
// and shows the sticky notice. Copy code is not offered (draw.io XML is not
// pasted back by hand); Download .drawio is, because the embedded editor
// imports it via File > Import from > Device (Storybook, 2026-12-05).
describe('ForgeGraphEditor — transient save failure', () => {
  afterEach(() => {
    dismissTransientSaveFailureNotice()
    document.body.innerHTML = ''
  })

  it('flushes the graph draft, then shows the notice with Download .drawio and no Copy code', async () => {
    vi.mocked(EventBus.$on).mockClear()
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = mount(ForgeGraphEditor, {
      props: { graphXml: XML, saveGraphAndExit: vi.fn(), doc: { title: 'Lamp' }, customContentId: undefined, graphEditorMode: 'diagram' },
      attachTo: document.body,
    })
    await flushPromises()
    ;(wrapper.vm as any).publishing = true

    handlerFor('save-failed-transient')()
    await flushPromises()

    expect((wrapper.vm as any).publishing).toBe(false)
    expect(flushDraftForSaveFailure).toHaveBeenCalledTimes(1)
    const [scope, draft] = vi.mocked(flushDraftForSaveFailure).mock.calls[0] as any[]
    expect(scope).toBe('new:graph:page:p1:diagram')
    expect(draft.code).toContain('value="Kept"')
    expect(draft.graphEditorMode).toBe('diagram')

    const notice = document.querySelector('[data-testid="save-failure-notice"]')!
    expect(notice.textContent).toContain('Your diagram is not lost. Choose "Save draft and close", then come back later and add a Draw.io diagram on this page. We will offer to restore it.')
    const buttons = [...notice.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['Save draft and close', 'Download .drawio', 'Keep editing'])

    buttons[1].click()
    await flushPromises()
    expect(saveAs).toHaveBeenCalledTimes(1)
    const [blob, name] = vi.mocked(saveAs).mock.calls[0] as any[]
    expect(name).toBe('Lamp.drawio')
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(blob as Blob)
    })
    expect(text).toContain('value="Kept"')

    buttons[0].click()
    await flushPromises()
    expect(flushDraftForSaveFailure).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
