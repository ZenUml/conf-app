import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { createApp, onBeforeUnmount, onMounted, ref } from 'vue'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import SwaggerEditorBundle from 'swagger-editor'
import 'swagger-editor/dist/swagger-editor.css'
import '@/assets/swagger-editor.css'
import store from '@/model/store2'
import { createOpenApiEditorState } from '@/model/OpenApi/OpenApiEditorState'
import SyntaxErrorBox from '@/components/SyntaxErrorBox.vue'
import SwaggerEditor from './SwaggerEditor'

const meta = {
  title: 'Editor/Diagram/SwaggerEditor',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta

function editorStory(withError: boolean): StoryObj<typeof meta> {
  return {
    render: () => ({
      setup() {
        const host = ref<HTMLDivElement>()
        const previous = { diagram: store.state.diagram, error: store.state.error }
        let root: Root
        let errorBox: ReturnType<typeof createApp>
        onMounted(() => {
          const diagram = createOpenApiEditorState()
          if (withError) diagram.code += '\npaths: {}'
          store.state.diagram = diagram
          store.commit('updateError', withError ? 'Duplicate mapping key: paths' : null)
          root = createRoot(host.value!)
          flushSync(() => root.render(createElement(SwaggerEditor, { saveAndExit: () => {} })))
          const editor = SwaggerEditorBundle({ dom_id: '#swagger-editor', presets: [] })
          editor.specActions.updateSpec(diagram.code)
          errorBox = createApp(SyntaxErrorBox).use(store)
          errorBox.mount(host.value!.querySelector('#syntax-error-box')!)
        })
        onBeforeUnmount(() => {
          errorBox?.unmount()
          root?.unmount()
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
