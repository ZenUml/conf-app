import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { createApp, onBeforeUnmount, onMounted, ref } from 'vue'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import SwaggerEditorBundle from 'swagger-editor'
import 'swagger-editor/dist/swagger-editor.css'
import '@/assets/swagger-editor.css'
import store from '@/model/store2'
import { captureOpenApiEditorBaseline, createOpenApiEditorState } from '@/model/OpenApi/OpenApiEditorState'
import { editorSourcePlugin } from '@/utils/openapi/editorSource'
import SyntaxErrorBox from '@/components/SyntaxErrorBox.vue'
import SwaggerEditor from './SwaggerEditor'

const meta = {
  title: 'Editor/Diagram/SwaggerEditor',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta

function editorStory(withError: boolean, savedSource?: string): StoryObj<typeof meta> {
  return {
    render: () => ({
      setup() {
        const host = ref<HTMLDivElement>()
        const previous = { diagram: store.state.diagram, error: store.state.error }
        const globals = { diagram: window.diagram, editor: window.editor, updateSpec: window.updateSpec,
          specContent: window.specContent, specListeners: window.specListeners }
        let root: Root
        let errorBox: ReturnType<typeof createApp>
        onMounted(() => {
          const diagram = createOpenApiEditorState()
          if (savedSource) {
            diagram.id = 'storybook-openapi'
            diagram.code = savedSource
          }
          if (withError) diagram.code += '\npaths: {}'
          window.diagram = diagram
          window.specListeners = []
          store.state.diagram = diagram
          store.commit('updateError', withError ? 'Duplicate mapping key: paths' : null)
          root = createRoot(host.value!)
          flushSync(() => root.render(createElement(SwaggerEditor, {
            saveAndExit: () => {}, initial: captureOpenApiEditorBaseline(diagram), isNew: !savedSource,
          })))
          window.editor = SwaggerEditorBundle({ dom_id: '#swagger-editor', presets: [], plugins: [editorSourcePlugin] })
          window.updateSpec(diagram.code ?? '')
          window.specListeners.push(code => store.dispatch('updateCode2', code))
          errorBox = createApp(SyntaxErrorBox).use(store)
          errorBox.mount(host.value!.querySelector('#syntax-error-box')!)
        })
        onBeforeUnmount(() => {
          errorBox?.unmount()
          root?.unmount()
          Object.assign(window, globals)
          store.state.diagram = previous.diagram
          store.commit('updateError', previous.error)
        })
        return { host }
      },
      template: '<div ref="host" />',
    }),
  }
}

export const CodePanel = editorStory(false)
export const WithErrorBar = editorStory(true)
export const SavedDocument = editorStory(false, 'openapi: 3.0.3\ninfo:\n  title: Orders API\n  version: 1.0.0\n# Public routes\npaths: {}')
export const SavedJson = editorStory(false, JSON.stringify({
  openapi: '3.0.3', info: { title: 'Orders API', version: '1.0.0' }, paths: {},
}, null, 2))
