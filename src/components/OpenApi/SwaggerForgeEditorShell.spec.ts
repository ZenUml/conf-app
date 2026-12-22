import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SwaggerForgeEditorShell from './SwaggerForgeEditorShell.vue'
import store from '@/model/store2'
import { captureOpenApiEditorBaseline, createOpenApiEditorState } from '@/model/OpenApi/OpenApiEditorState'
import { DiagramType } from '@/model/Diagram/Diagram'
import type { createEditorSourcePlugin } from '@/utils/openapi/editorSource'
import { validateOpenApiSpec } from '@/utils/openapi/validate'
import { getRepairSession } from '@/features/autoRepair/session'
import EventBus from '@/EventBus'

type SourcePlugin = ReturnType<typeof createEditorSourcePlugin>['plugin']
const makeAce = () => ({
  container: document.createElement('div'),
  getValue: () => window.specContent,
  session: { getLength: () => 4, getLine: () => 'paths: {}' },
  focus: vi.fn(),
  navigateFileEnd: vi.fn(),
  moveCursorTo: vi.fn(),
  resize: vi.fn(),
  isFocused: vi.fn(() => true),
  getCursorPosition: vi.fn(() => ({ row: 39, column: 0 })),
  isRowVisible: vi.fn((_row: number) => true),
  renderer: { scrollCursorIntoView: vi.fn() },
})
let loadAce: (args: { editor: ReturnType<typeof makeAce> }) => unknown

vi.mock('@/apis/aiTitleFeatureFlag', async importOriginal => ({
  ...await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>(),
  isAiChatEnabled: async () => true,
  isLocalFirstSyncEnabled: async () => true,
}))
vi.mock('@/utils/openapi/validate', () => ({ validateOpenApiSpec: vi.fn(async () => ({ valid: true, error: null })) }))
vi.mock('@/features/autoRepair/repairJob', async importOriginal => ({
  ...await importOriginal<typeof import('@/features/autoRepair/repairJob')>(),
  runRepairJob: async () => ({ code: source + '\n# fixed', metrics: {} }),
}))
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }))
vi.mock('@/utils/closeGuard', () => ({ setupCloseGuard: () => () => {} }))
vi.mock('swagger-editor', () => ({
  default: ({ dom_id, plugins }: { dom_id: string; plugins: SourcePlugin[] }) => {
    if (!document.querySelector(dom_id)) throw new Error('Swagger needs a mounted editor host')
    const specActions = { updateSpec: (code: string) => push(code) }
    const plugin = plugins[0]({ specActions })
    loadAce = plugin.statePlugins.editor.wrapActions.onLoad(vi.fn())
    const push = plugin.statePlugins.spec.wrapActions.updateSpec(vi.fn())
    return { specActions }
  },
}))

const source = '# retained\nopenapi: 3.0.3\ninfo: { title: Orders, version: 1 }\npaths: {}'
const saveAndExit = vi.fn()
let wrapper: VueWrapper
const globals = { diagram: window.diagram, editor: window.editor, specListeners: window.specListeners,
  specContent: window.specContent, updateSpec: window.updateSpec, SwaggerEditorBundle: window.SwaggerEditorBundle }
const previous = { diagram: store.state.diagram, error: store.state.error }

beforeEach(async () => {
  vi.clearAllMocks()
  window.specListeners = []
  localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Mermaid)
  const loadDocument = async () => {
    const diagram = { ...createOpenApiEditorState(), code: source, title: 'Orders', isNew: true }
    store.state.diagram = window.diagram = diagram
    return { initial: captureOpenApiEditorBaseline(diagram), isNew: true, saveAndExit }
  }
  wrapper = mount(SwaggerForgeEditorShell, {
    attachTo: document.body,
    props: { loadDocument },
    global: {
      plugins: [store],
      stubs: { SyntaxErrorBox: true, OpenApiTitleInput: true, AIChatPanel: true, McpPromoCard: true },
    },
  })
  await flushPromises()
})

afterEach(() => {
  if (wrapper.exists()) wrapper.unmount()
  getRepairSession(store).dispose()
  vi.unstubAllGlobals()
  localStorage.removeItem('zenuml-preferred-diagram-type')
  Object.assign(window, globals)
  Object.assign(store.state, previous)
})

it('uses the shared controls without diagram tabs, templates, or a preferred diagram type', async () => {
  expect(wrapper.find('[role="tab"]').exists()).toBe(false)
  expect(wrapper.find('[aria-label="Templates"]').exists()).toBe(false)
  expect(wrapper.get('.document-status').text()).toBe('New OpenAPI document')
  expect(store.state.diagram.diagramType).toBe(DiagramType.OpenApi)
  expect(window.specContent).toBe(source)
  const pane = wrapper.get('#swagger-editor').element
  await wrapper.get('[data-testid="ai-chat-toggle"]').trigger('click')
  const chat = wrapper.getComponent({ name: 'AIChatPanel' })
  const json = '{"openapi":"3.0.3","info":{"title":"  Updated  "}}'
  chat.vm.$emit('apply-code', json)
  await nextTick()
  expect(window.specContent).toBe(json)
  expect(store.state.diagram.title).toBe('  Updated  ')
  expect(wrapper.get('#swagger-editor').element).toBe(pane)
  const publish = wrapper.get('button[aria-label="Publish"]')
  await publish.trigger('click')
  await publish.trigger('click')
  expect(saveAndExit).toHaveBeenCalledOnce()
  expect(pane.closest('[inert]')).not.toBeNull()
  expect(wrapper.get('.workspace-container').attributes('aria-busy')).toBe('true')
  EventBus.$emit('save-error', new Error('retry'))
  await nextTick()
  expect(publish.attributes('disabled')).toBeUndefined()
  expect(pane.closest('[inert]')).toBeNull()
})

it('keeps comments, line endings and JSON syntax when editing the title', async () => {
  const title = wrapper.getComponent({ name: 'OpenApiTitleInput' })
  const yaml = '# retained\r\ninfo:\r\n  title: Orders # API title\r\n  version: 1.2.0\r\npaths: {}'
  window.updateSpec(yaml)
  title.vm.$emit('title-change', 'Invoices')
  expect(window.specContent).toBe(yaml.replace('Orders', 'Invoices'))
  const json = '{ "info": { "title": "Invoices", "version": "1" }, "paths": {} }'
  window.updateSpec(json)
  title.vm.$emit('title-change', 'Accounts "v2"')
  expect(window.specContent).toBe(json.replace('"Invoices"', JSON.stringify('Accounts "v2"')))
  expect(store.state.diagram.title).toBe('Accounts "v2"')
})

it('synchronizes title edits and preserves the last title during invalid YAML', async () => {
  const title = wrapper.getComponent({ name: 'OpenApiTitleInput' })
  title.vm.$emit('title-change', 'New title')
  expect(window.specContent).toContain('title: New title')
  window.updateSpec('info: [')
  await nextTick()
  expect(wrapper.text()).toContain('YAML parsing error')
  expect(store.state.diagram.title).toBe('New title')
  window.updateSpec("info: { title: '' }")
  await nextTick()
  expect(wrapper.text()).not.toContain('YAML parsing error')
  expect(wrapper.get('button[aria-label="Publish"]').attributes('disabled')).toBeDefined()
  expect(wrapper.text()).toContain('Add an API title to publish')
  expect(window.specContent).toBe("info: { title: '' }")
})

it('refits without revealing an offscreen caret when reading another part of the spec', async () => {
  const editor = makeAce()
  Object.defineProperty(editor.container, 'clientHeight', { value: 618 })
  editor.getCursorPosition.mockReturnValue({ row: 0, column: 0 })
  editor.isRowVisible.mockReturnValue(false)
  stubResizeObservers()
  loadAce({ editor })
  const session = getRepairSession(store)
  session.configure(true)
  store.commit('updateError', 'Syntax error')
  await session.request()
  session.previewReady(session.state.sessionId)
  await session.apply()
  await new Promise(requestAnimationFrame)
  expect(editor.resize).toHaveBeenCalledWith(true)
  expect(editor.moveCursorTo).not.toHaveBeenCalled()
  expect(editor.renderer.scrollCursorIntoView).not.toHaveBeenCalled()
  expect(editor.focus).not.toHaveBeenCalled()
})

it.each([true, false])('resumes editing at the new end when the caret was visible before refit: %s', async visible => {
  const editor = makeAce()
  Object.defineProperty(editor.container, 'clientHeight', { value: 618 })
  editor.getCursorPosition.mockReturnValue({ row: 3, column: 9 })
  editor.isRowVisible.mockReturnValueOnce(visible)
  editor.isFocused.mockReturnValue(false)
  stubResizeObservers()
  loadAce({ editor })
  const session = getRepairSession(store)
  session.configure(true)
  store.commit('updateError', 'Syntax error')
  await session.request()
  session.previewReady(session.state.sessionId)
  expect(session.state.phase).toBe('ready')
  await session.apply()
  expect(window.specContent).toBe(source + '\n# fixed')
  expect(editor.resize).not.toHaveBeenCalled()
  await new Promise(requestAnimationFrame)
  expect(editor.resize).toHaveBeenCalledWith(true)
  expect(editor.navigateFileEnd).toHaveBeenCalledOnce()
  expect(editor.renderer.scrollCursorIntoView).toHaveBeenCalledOnce()
  expect(editor.focus).toHaveBeenCalledOnce()

  session.undo()
  expect(window.specContent).toBe(source)
  await new Promise(requestAnimationFrame)
  expect(editor.resize).toHaveBeenCalledTimes(2)
  expect(editor.focus).toHaveBeenCalledOnce()

  store.commit('updateCode2', source + '\n# another edit')
  wrapper.unmount()
  await new Promise(requestAnimationFrame)
  expect(editor.resize).toHaveBeenCalledTimes(2)
})

function stubResizeObservers() {
  const observers: Observer[] = []
  class Observer {
    observe = vi.fn()
    disconnect = vi.fn()
    constructor(private notify: ResizeObserverCallback) { observers.push(this) }
    size(width: number, height: number) {
      this.notify([{ contentRect: { width, height } } as ResizeObserverEntry], this)
    }
    unobserve = vi.fn()
  }
  vi.stubGlobal('ResizeObserver', Observer)
  return observers
}

it('keeps Ace sized to the visible pane as the error and repair bars change height', () => {
  const observers = stubResizeObservers()
  const editor = makeAce()
  loadAce({ editor })
  const observer = observers[0]
  expect(observer.observe).toHaveBeenCalledWith(editor.container)
  for (const height of [578, 628, 670]) observer.size(740, height)
  expect(editor.resize).toHaveBeenCalledTimes(3)
  observer.size(0, 670)
  observer.size(740, 0)
  expect(editor.resize).toHaveBeenCalledTimes(3)
  observer.size(740, 670)
  expect(editor.resize).toHaveBeenCalledTimes(4)
  expect(editor.renderer.scrollCursorIntoView).not.toHaveBeenCalled()
  observer.size(740, 578)
  expect(editor.isRowVisible).toHaveBeenCalledWith(39)
  expect(editor.renderer.scrollCursorIntoView).toHaveBeenCalledOnce()
  editor.isRowVisible.mockReturnValue(false)
  observer.size(740, 540)
  editor.isFocused.mockReturnValue(false)
  editor.isRowVisible.mockReturnValue(true)
  observer.size(740, 500)
  expect(editor.renderer.scrollCursorIntoView).toHaveBeenCalledOnce()

  const replacement = makeAce()
  editor.resize.mockClear()
  loadAce({ editor: replacement })
  expect(observer.disconnect).toHaveBeenCalledOnce()
  observer.size(740, 578)
  expect(editor.resize).not.toHaveBeenCalled()
  expect(observers[1].observe).toHaveBeenCalledWith(replacement.container)
  wrapper.unmount()
  expect(observers[1].disconnect).toHaveBeenCalledOnce()
  observers[1].size(740, 628)
  expect(replacement.resize).not.toHaveBeenCalled()
})

it('removes source listeners and cancels deferred validation on close', async () => {
  vi.useFakeTimers()
  try {
    window.updateSpec(source + '\n# edit')
    wrapper.unmount()
    expect(window.specListeners).toHaveLength(0)
    store.commit('updateCode2', 'from another editor')
    expect(window.specContent).toBe(source + '\n# edit')
    await vi.advanceTimersByTimeAsync(1200)
    expect(validateOpenApiSpec).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
