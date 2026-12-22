import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EventBus from '@/EventBus'
import { isAiChatEnabled } from '@/apis/aiTitleFeatureFlag'
import Header from '@/components/Header/Header.vue'
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram'
import { extractOpenApiTitle } from '@/model/OpenApi/OpenApiEditorState'
import store from '@/model/store2'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { setupCloseGuard } from '@/utils/closeGuard'
import { clearDraftSync, flushDraftForSaveFailure, loadDraft, makeDebouncedDraftSaver, saveDraftSync } from '@/utils/draftStore'
import { dismissSaveFailureNotice } from '@/utils/saveFailureNotice'

const { closeEditor, reloadViewer } = vi.hoisted(() => ({
  closeEditor: vi.fn(),
  reloadViewer: vi.fn(),
}))

vi.mock('@/apis/aiTitleFeatureFlag', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>(),
  isAiChatEnabled: vi.fn(),
  isLocalFirstSyncEnabled: vi.fn().mockResolvedValue(false),
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/model/globals/forgeGlobal', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/model/globals/forgeGlobal')>(),
  getView: vi.fn(async () => ({ close: closeEditor })),
}))
vi.mock('@/utils/loadFailedRetry', () => ({ reloadViewer }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: vi.fn(() => vi.fn()) }))
vi.mock('@/utils/draftStore', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/draftStore')>(),
  makeDebouncedDraftSaver: vi.fn(() => ({
    save: vi.fn(),
    flush: vi.fn(),
    cancel: vi.fn(),
    replaceAfterReview: vi.fn(),
  })),
  loadDraft: vi.fn().mockResolvedValue(null),
  clearDraft: vi.fn().mockResolvedValue(undefined),
  clearDraftSync: vi.fn(),
  primeCloudId: vi.fn().mockResolvedValue(undefined),
  getCachedCloudId: vi.fn(() => 'cloud'),
  getCachedSavedVersionUpdatedAt: vi.fn(() => 10),
  flushDraftForSaveFailure: vi.fn(() => true),
  saveDraftSync: vi.fn(),
  newDraftScope: vi.fn((kind: string) => `new:${kind}:page:P1`),
}))

const original = 'openapi: 3.0.0\ninfo: { title: A }'
const edited = 'openapi: 3.0.0\ninfo: { title: B }'
const aiChatToggle = '[data-testid="ai-chat-toggle"]'
const publishButton = 'button[aria-label="Publish"]'
const notice = () => document.querySelector<HTMLElement>('[data-zenuml-save-failure-notice]')
const noticeButton = (text: string) =>
  [...(notice()?.querySelectorAll('button') ?? [])].find(button => button.textContent === text)

let previousDiagram: typeof store.state.diagram
let previousSpec: string

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isAiChatEnabled).mockResolvedValue(false)
  previousDiagram = store.state.diagram
  previousSpec = window.specContent
})

afterEach(() => {
  dismissSaveFailureNotice()
  store.state.diagram = previousDiagram
  window.specContent = previousSpec
})

async function renderHeader({ isNew = false, aiChatOpen = false } = {}) {
  const initial = { code: original, title: 'A' }
  store.state.diagram = {
    ...NULL_DIAGRAM,
    ...initial,
    id: isNew ? '' : 'cc-1',
    diagramType: DiagramType.OpenApi,
    isNew,
  }
  window.specContent = initial.code
  const wrapper = mount(Header, {
    attachTo: document.body,
    global: { plugins: [store], stubs: { OpenApiTitleInput: true } },
    props: { openApi: { initial, isNew, saveAndExit: vi.fn() }, aiChatOpen },
  })
  await flushPromises()
  return wrapper
}

function typeSpec(code: string) {
  window.specContent = code
  store.commit('updateCode2', code)
  store.commit('updateTitle', extractOpenApiTitle(code) ?? '')
  return nextTick()
}

function failLoad() {
  store.state.diagram = {
    ...store.state.diagram,
    code: '',
    loadError: { directFetchStatus: 'other_error', errorClass: 'structured' },
  }
  return nextTick()
}

function draftSaver() {
  return vi.mocked(makeDebouncedDraftSaver).mock.results.at(-1)!.value
}

function runCloseGuard() {
  const onClose = vi.mocked(setupCloseGuard).mock.calls.at(-1)![0]
  return onClose()
}

describe('OpenAPI Header AI Chat feature flag', () => {
  it('shows the active AI Chat action and emits its toggle', async () => {
    vi.mocked(isAiChatEnabled).mockResolvedValue(true)
    const wrapper = await renderHeader({ aiChatOpen: true })
    const toggle = wrapper.get(aiChatToggle)

    expect(toggle.classes()).toContain('bg-violet-100')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('ai_chat_button_shown', {
      feature_area: 'ai',
      surface: 'editor',
      macro_type: 'openapi',
    })
    await toggle.trigger('click')
    expect(wrapper.emitted('toggle-ai-chat')).toHaveLength(1)
  })

  it('hides AI Chat when its independent feature flag is disabled', async () => {
    const wrapper = await renderHeader({ aiChatOpen: true })

    expect(wrapper.find(aiChatToggle).exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_chat_button_shown', expect.anything())
  })
})

describe('OpenAPI Header when the saved document could not be loaded (01.05)', () => {
  it('shows the warning, disables Publish, and keeps no draft', async () => {
    const wrapper = await renderHeader()
    const publish = wrapper.get<HTMLButtonElement>(publishButton).element
    expect(publish.disabled).toBe(false)
    await failLoad()

    expect(notice()?.getAttribute('data-kind')).toBe('load-failed')
    expect(publish.disabled).toBe(true)

    await typeSpec('openapi: 3.0.0')
    expect(draftSaver().save).not.toHaveBeenCalled()
    await runCloseGuard()
    expect(saveDraftSync).not.toHaveBeenCalled()
  })

  it('does not draft the empty spec Swagger receives in the same task as the failure', async () => {
    await renderHeader()
    const saver = draftSaver()

    void failLoad()
    await typeSpec('')

    expect(saver.save).not.toHaveBeenCalled()
  })

  it('makes the editor read-only and focuses Close editor', async () => {
    const wrapper = await renderHeader()
    await failLoad()

    expect(wrapper.get('header').element.closest('[inert]')).not.toBeNull()
    expect(document.activeElement).toBe(noticeButton('Close editor'))
  })

  it('closes the editor and retries loading from the warning actions', async () => {
    await renderHeader()
    await failLoad()

    noticeButton('Close editor')!.click()
    await flushPromises()
    expect(closeEditor).toHaveBeenCalledTimes(1)
    noticeButton('Try again')!.click()
    expect(reloadViewer).toHaveBeenCalledTimes(1)
  })

  it('shows no warning and enables Publish according to the title when the document loads', async () => {
    const wrapper = await renderHeader()
    const publish = wrapper.get<HTMLButtonElement>(publishButton).element

    expect(notice()).toBeNull()
    expect(loadDraft).toHaveBeenCalled()
    expect(publish.disabled).toBe(false)

    await typeSpec('openapi: 3.0.0')
    expect(publish.disabled).toBe(true)
  })
})

// view.submit can destroy the iframe before 'saved', so the recovery copy
// must be cleared at commit and cannot be re-created during teardown.
describe('OpenAPI Header draft at Publish commit', () => {
  it('keeps changes newer than the submitted snapshot even if the view closes before saved', async () => {
    const wrapper = await renderHeader()
    await typeSpec(edited)
    await wrapper.get(publishButton).trigger('click')
    const later = edited + '\n# after click'
    await typeSpec(later)
    EventBus.$emit('publish-committing', 'cc-1')
    await runCloseGuard()
    expect(clearDraftSync).not.toHaveBeenCalled()
    expect(flushDraftForSaveFailure).toHaveBeenCalledWith('edit:cc-1', expect.objectContaining({ code: later, editedDuringPublish: true }))
  })

  it('retains the page draft if moving late edits to the new content id fails', async () => {
    const wrapper = await renderHeader({ isNew: true })
    await typeSpec(edited)
    await wrapper.get(publishButton).trigger('click')
    await typeSpec(edited + '\n# after click')
    vi.mocked(flushDraftForSaveFailure).mockReturnValueOnce(false)
    EventBus.$emit('publish-committing', '42')
    expect(flushDraftForSaveFailure).toHaveBeenCalledWith('edit:42', expect.objectContaining({ editedDuringPublish: true }))
    expect(clearDraftSync).not.toHaveBeenCalled()
  })

  it('offers a later edit even if the macro timestamp was written after the draft', async () => {
    vi.mocked(loadDraft).mockResolvedValueOnce({ code: edited, title: 'B', editedDuringPublish: true, savedAt: 1 })
    const listener = vi.fn()
    EventBus.$on('draft-available', listener)
    try {
      await renderHeader()
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ scope: 'edit:cc-1', draft: expect.objectContaining({ code: edited }) }))
    } finally {
      EventBus.$off('draft-available', listener)
    }
  })

  it('clears the draft synchronously when Publish commits', async () => {
    await renderHeader({ isNew: true })
    const saver = draftSaver()
    await typeSpec(edited)

    EventBus.$emit('publish-committing', '42')

    expect(saver.cancel).toHaveBeenCalled()
    expect(clearDraftSync).toHaveBeenCalledWith('new:openapi:page:P1')
  })

  it('does not re-create the draft from the saver or the close guard after commit', async () => {
    await renderHeader({ isNew: true })
    const saver = draftSaver()
    await typeSpec(edited)
    vi.mocked(saver.save).mockClear()

    EventBus.$emit('publish-committing', '42')
    await typeSpec(edited + '\n# late')
    await runCloseGuard()

    expect(saver.save).not.toHaveBeenCalled()
    expect(saveDraftSync).not.toHaveBeenCalled()
  })

  it('writes the draft back when view.submit fails after commit', async () => {
    await renderHeader({ isNew: true })
    await typeSpec(edited)

    EventBus.$emit('publish-commit-failed', new Error('before commit'))
    expect(saveDraftSync).not.toHaveBeenCalled()

    EventBus.$emit('publish-committing', '42')
    EventBus.$emit('publish-commit-failed', new Error('MACRO_NOT_FOUND'))

    expect(saveDraftSync).toHaveBeenCalledWith('new:openapi:page:P1', 'cloud', expect.objectContaining({ code: edited }))
  })

  it('does not re-save published content when the editor closes after a successful save', async () => {
    await renderHeader({ isNew: true })
    await typeSpec(edited)

    EventBus.$emit('saved', '42')
    await runCloseGuard()

    expect(saveDraftSync).not.toHaveBeenCalled()
  })
})
