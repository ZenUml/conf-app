<template>
  <OpenApiTitleInput
    :title="diagram.title ?? ''"
    :spec="diagram.code ?? ''"
    :restore-revision="restoreRevision"
    @title-change="changeTitle"
  />
  <div v-if="parseError" class="text-red-500 text-xs pb-1">
    Note: YAML parsing error detected. Title changes may not be saved to the specification.
  </div>
</template>

<script setup lang="ts">
import yaml from 'js-yaml'
import { computed, ref, watch } from 'vue'
import { useStore } from 'vuex'
import { getOpenApiTitleField } from '@/model/OpenApi/OpenApiEditorState'
import OpenApiTitleInput from './OpenApiTitleInput.vue'

const store = useStore()
const diagram = computed(() => store.state.diagram)
const parseError = ref(false)
const restoreRevision = ref(0)
defineExpose({ cancelGeneration: () => { restoreRevision.value++ } })

// Only an explicit title edit may reserialize the spec. Source edits, AI
// changes and review restores must retain the original comments and format.
watch(() => diagram.value.code, source => {
  try {
    yaml.loadAll(source ?? '', document => {
      const title = getOpenApiTitleField(document)
      if (title !== undefined && title !== diagram.value.title) store.commit('updateTitle', title)
    })
    parseError.value = false
  } catch {
    parseError.value = true
  }
}, { immediate: true, flush: 'sync' })

function changeTitle(title: string) {
  store.commit('updateTitle', title)
  try {
    yaml.loadAll(diagram.value.code ?? '', document => {
      const spec = document as { info?: { title?: string } } | null
      if (spec?.info) {
        spec.info.title = title
        store.dispatch('updateCode2', yaml.dump(spec))
      }
    })
    parseError.value = false
  } catch {
    parseError.value = true
  }
}
</script>
