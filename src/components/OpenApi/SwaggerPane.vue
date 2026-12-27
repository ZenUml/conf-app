<template>
  <div id="swagger-editor" class="min-w-0 min-h-0 flex-1 overflow-auto" @paste.capture="recordPaste" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useStore } from 'vuex'
import { debounce } from 'lodash'
import SwaggerEditorBundle from 'swagger-editor'
import { createEditorSourcePlugin } from '@/utils/openapi/editorSource'
import { validateOpenApiSpec } from '@/utils/openapi/validate'
import { getRepairSession } from '@/features/autoRepair/session'

const store = useStore()
const sourcePlugin = createEditorSourcePlugin()
let revision = 0
let unsubscribe: (() => void) | undefined
let paste: { text: string; before: string; at: number } | undefined

const validate = debounce(async (source: string, version: number) => {
  if (!source?.trim()) return
  const result = await validateOpenApiSpec(source)
  if (revision === version && store.state.diagram.code === source) {
    store.dispatch('updateError', result.error)
  }
}, 1000)

function recordPaste(event: ClipboardEvent) {
  if (event.clipboardData && (event.target as HTMLElement)?.closest('.ace_editor')) {
    paste = { text: event.clipboardData.getData('text/plain'), before: store.state.diagram.code, at: Date.now() }
  }
}

function sourceChanged(source: string) {
  if (source !== store.state.diagram.code) store.dispatch('updateCode2', source)
  store.dispatch('updateError', null)
  validate(source, ++revision)
  if (paste && Date.now() - paste.at < 1000 && paste.before !== source) {
    getRepairSession(store).recordPaste(paste.text)
  }
  paste = undefined
}

onMounted(() => {
  window.SwaggerEditorBundle = SwaggerEditorBundle
  window.editor = SwaggerEditorBundle({ dom_id: '#swagger-editor', presets: [], plugins: [sourcePlugin.plugin] })
  // Install the listener after initialization, so Swagger's own sample never
  // becomes the document. In the other direction, AI edits arrive via Vuex.
  window.updateSpec(store.state.diagram.code)
  window.specListeners ??= []
  window.specListeners.push(sourceChanged)
  unsubscribe = store.subscribe((mutation, state) => {
    if (mutation.type === 'updateCode2' && window.specContent !== state.diagram.code) {
      const repair = getRepairSession(store).state
      const source = state.diagram.code ?? ''
      sourcePlugin.updateFromStore(source, repair.applying && repair.candidate === source)
    }
  })
  sourceChanged(store.state.diagram.code)
})

onBeforeUnmount(() => {
  sourcePlugin.dispose()
  revision++
  validate.cancel()
  unsubscribe?.()
  window.specListeners = window.specListeners.filter(listener => listener !== sourceChanged)
})
</script>

<style src="swagger-editor/dist/swagger-editor.css"></style>
<style src="../../assets/swagger-editor.css"></style>
