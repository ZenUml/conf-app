<template>
  <div v-if="failed" role="status">Could not load the API documentation.</div>
  <div v-else ref="host" class="api"></div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import spec from './orders.openapi.json'

const host = ref<HTMLElement>()
const failed = ref(false)
onMounted(async () => {
  try {
    const [{ default: SwaggerUI }] = await Promise.all([
      import('swagger-ui'), import('swagger-ui/dist/swagger-ui.css'),
    ])
    if (!host.value) return
    SwaggerUI({
      domNode: host.value, spec, presets: [SwaggerUI.presets.apis],
      supportedSubmitMethods: [], validatorUrl: null,
      requestInterceptor: () => { throw new Error('Read-only example') },
    })
  } catch {
    failed.value = true
  }
})
</script>

<style scoped>
.api { max-height: 55vh; overflow: auto; }
.api :deep(.swagger-ui .info) { margin: 10px 0; }
</style>
