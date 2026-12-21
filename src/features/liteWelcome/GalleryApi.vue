<template>
  <div v-if="failed" role="status">Could not load the API documentation.</div>
  <template v-else>
    <p v-if="loading" class="loading" role="status">Loading API documentation…</p>
    <div ref="host" class="api" :aria-busy="loading"></div>
  </template>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import spec from './orders.openapi.json'

const host = ref<HTMLElement>()
const loading = ref(true)
const failed = ref(false)
onMounted(async () => {
  try {
    const [{ default: SwaggerUI }] = await Promise.all([
      import('swagger-ui'), import('swagger-ui/dist/swagger-ui.css'),
    ])
    if (!host.value) return
    SwaggerUI({
      domNode: host.value, spec, presets: [SwaggerUI.presets.apis],
      onComplete: () => { loading.value = false },
      supportedSubmitMethods: [], validatorUrl: null,
      requestInterceptor: () => { throw new Error('Read-only example') },
    })
  } catch {
    failed.value = true
  }
})
</script>

<style scoped>
.loading { padding: 48px 0; text-align: center; color: #44546f; }
.api { max-height: 55vh; overflow: auto; }
.api :deep(.swagger-ui .info) { margin: 10px 0; }
</style>
