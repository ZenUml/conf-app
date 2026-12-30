<template>
  <OpenApiTitleInput
    :title="diagram.title ?? ''"
    :spec="diagram.code ?? ''"
    :restore-revision="restoreRevision"
    @title-change="changeTitle"
  />
  <div v-if="parseError || titleEditError" class="text-red-500 text-xs pb-1">
    {{ parseError
      ? 'Note: YAML parsing error detected. Title changes may not be saved to the specification.'
      : 'The title change could not be applied to the specification.' }}
  </div>
</template>

<script setup lang="ts">
import yaml from 'js-yaml'
import { computed, ref, watch } from 'vue'
import { useStore } from 'vuex'
import { getOpenApiTitleField } from '@/model/OpenApi/OpenApiEditorState'
import { updateOpenApiTitle } from '@/utils/openapi/updateOpenApiTitle'
import OpenApiTitleInput from './OpenApiTitleInput.vue'

const store = useStore()
const diagram = computed(() => store.state.diagram)
const parseError = ref(false)
const titleEditError = ref(false)
const restoreRevision = ref(0)
defineExpose({ cancelGeneration: () => { restoreRevision.value++ } })

// Source edits, AI changes and review restores only mirror the title.
watch(() => diagram.value.code, source => {
  titleEditError.value = false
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
  const source = diagram.value.code ?? ''
  try {
    const updated = updateOpenApiTitle(source, title)
    parseError.value = false
    titleEditError.value = updated === undefined
    if (updated !== undefined && updated !== source) store.dispatch('updateCode2', updated)
  } catch {
    parseError.value = true
  }
}
</script>
