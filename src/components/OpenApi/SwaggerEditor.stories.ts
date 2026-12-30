import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import { onMounted, onUnmounted } from 'vue'
import store from '@/model/store2'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { captureOpenApiEditorBaseline, createOpenApiEditorState } from '@/model/OpenApi/OpenApiEditorState'
import Workspace from '@/components/Workspace.vue'
import SwaggerPane from './SwaggerPane.vue'

setup(app => { app.use(store) })

const meta = {
  title: 'Editor/Diagram/SwaggerEditor',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta

function editorStory(withError: boolean, savedSource?: string, currentSource?: string): StoryObj<typeof meta> {
  return {
    render: () => ({
      components: { Workspace, SwaggerPane },
      setup() {
        const previous = { diagram: store.state.diagram, error: store.state.error, isForge: forgeGlobal.isForge }
        // Use the same standalone feature flags as the diagram workspace stories.
        forgeGlobal.isForge = false
        const globals = { diagram: window.diagram, editor: window.editor, updateSpec: window.updateSpec,
          specContent: window.specContent, specListeners: window.specListeners, SwaggerEditorBundle: window.SwaggerEditorBundle }
        const diagram = createOpenApiEditorState()
        if (savedSource) {
          diagram.id = currentSource ? 'storybook-openapi-scrollbar-markers' : 'storybook-openapi'
          diagram.code = savedSource
        }
        if (withError) diagram.code += '\npaths: {}'
        const initial = captureOpenApiEditorBaseline(diagram)
        diagram.title = initial.title
        window.diagram = diagram
        window.specListeners = []
        store.state.diagram = diagram
        onMounted(() => {
          if (currentSource !== undefined) window.updateSpec(currentSource)
          if (withError) store.commit('updateError', 'Duplicate mapping key: paths')
        })
        onUnmounted(() => {
          Object.assign(window, globals)
          forgeGlobal.isForge = previous.isForge
          store.state.diagram = previous.diagram
          store.commit('updateError', previous.error)
        })
        return { openApi: { initial, isNew: !savedSource, saveAndExit: () => {} } }
      },
      template: '<Workspace :open-api="openApi"><SwaggerPane /></Workspace>',
    }),
  }
}

export const CodePanel = editorStory(false)
export const WithErrorBar = editorStory(true)
export const SavedDocument = editorStory(false, 'openapi: 3.0.3\ninfo:\n  title: Orders API\n  version: 1.0.0\n# Public routes\npaths: {}')
export const SavedJson = editorStory(false, JSON.stringify({
  openapi: '3.0.3', info: { title: 'Orders API', version: '1.0.0' }, paths: {},
}, null, 2))

const orderEndpoints = [
  ['orders', 'List orders'],
  ['customers', 'List customers'],
  ['items', 'List order items'],
  ['reservations', 'List stock reservations'],
  ['payments', 'List payment authorisations'],
  ['packages', 'List packages'],
  ['shipments', 'List shipments'],
  ['tracking-events', 'List tracking events'],
  ['receipts', 'List receipts'],
  ['packing-slips', 'List archived packing slips'],
  ['returns', 'List returns'],
]
const orderApi = `openapi: 3.0.3
info:
  title: Orders API
  version: 1.0.0
paths:
` + orderEndpoints.map(([path, summary]) => `  /${path}:
    get:
      summary: ${summary}
      operationId: list_${path.replaceAll('-', '_')}${path === 'packing-slips' ? '\n      deprecated: true' : ''}
      responses:
        '200':
          description: Successful response`).join('\n')

export const ScrollbarMarkers = editorStory(false, orderApi, orderApi
  .replace('summary: List orders', 'summary: List submitted orders')
  .replace('summary: List packages', 'summary: List packages\n      description: Includes packages that are waiting for pickup.')
  .replace('      deprecated: true\n', ''))

const orders = `openapi: 3.0.3
info: { title: Orders API, version: '1.0' }
paths:
  /orders:
    get:
      responses:
        '200':
          description: OK
      x-cache: true`

export const BlockRevert = editorStory(false, orders, orders
  .replace('/orders:', '/order:')
  .replace('      responses:', '      summary: List orders\n      operationId: listOrders\n      tags: [Orders]\n      responses:')
  .replace('\n      x-cache: true', ''))
