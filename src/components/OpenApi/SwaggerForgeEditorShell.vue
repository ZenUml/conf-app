<template>
  <Workspace v-if="document" :open-api="document">
    <SwaggerPane />
  </Workspace>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import Workspace from '@/components/Workspace.vue'
import SwaggerPane from './SwaggerPane.vue'
import type { OpenApiDocument } from './document'

// PaywallGate and the direct entry use the same bootstrap. Wait for the real
// document so drafts, review and the editor never observe Swagger's sample.
const props = defineProps<{ loadDocument: () => Promise<OpenApiDocument> }>()
const document = shallowRef<OpenApiDocument>()
let disposed = false
onMounted(async () => {
  const loaded = await props.loadDocument()
  if (!disposed) document.value = loaded
})
onBeforeUnmount(() => { disposed = true })
</script>
