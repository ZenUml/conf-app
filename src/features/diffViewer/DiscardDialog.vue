<template>
  <dialog ref="modal" aria-labelledby="discard-title" aria-describedby="discard-impact"
    @cancel.prevent="emit('cancel', 'escape')" @keydown.esc.stop>
    <h2 id="discard-title">{{ heading }}</h2>
    <p id="discard-impact">
      <template v-if="!multiple">
        “{{ title || 'Untitled diagram' }}” will revert to its last saved version.<br>
        Your unpublished edits will be lost.
      </template>
      <template v-else-if="result.changedProperties.length">
        Restore the selected changes to the last saved version.<br>
        You’ll lose the unpublished edits in your selection.
      </template>
      <template v-else>
        Restore the selected tabs to their last saved version.<br>
        Your changes to those tabs will be lost.
      </template>
    </p>
    <fieldset v-if="multiple" aria-label="Changes to discard">
      <label>
        <input v-model="scope" type="radio" value="current_type" name="discard-scope">
        <span>{{ tab.key === 'properties' ? 'Document properties' : tab.label }} only</span>
        <span>{{ changeLabel(tab.count) }}</span>
      </label>
      <label>
        <input v-model="scope" type="radio" value="all" name="discard-scope">
        <span>{{ allLabel }}</span>
        <span>{{ changeLabel(result.count) }}</span>
      </label>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer>
      <button ref="keep" type="button" autofocus @click="emit('cancel', 'keep_changes')">Keep changes</button>
      <button type="button" class="danger" @click="emit('confirm', scope)">
        {{ multiple && count !== null ? 'Discard ' + changeLabel(count) : 'Discard changes' }}
      </button>
    </footer>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { changeLabel, type Comparison, type ReviewTab } from './document'

const props = defineProps<{ result: Comparison; tab: ReviewTab; title?: string; error: string }>()
const emit = defineEmits<{
  cancel: [reason: 'keep_changes' | 'escape']
  confirm: [scope: 'current_type' | 'all']
}>()
const multiple = props.result.tabs.length > 1
const scope = ref<'current_type' | 'all'>(multiple ? 'current_type' : 'all')
const count = computed(() => scope.value === 'all' ? props.result.count : props.tab.count)
const allLabel = computed(() => {
  const { changedProperties, changedSources } = props.result
  return changedProperties.length ? 'Entire document, including ' + changedProperties.join(' and ') : 'All ' + changedSources + ' tabs'
})
const heading = computed(() => {
  if (multiple) return 'Discard changes?'
  if (count.value === null) return 'Discard all changes?'
  return count.value === 1 ? 'Discard this change?' : 'Discard all ' + changeLabel(count.value) + '?'
})
const modal = ref<HTMLDialogElement>()
const keep = ref<HTMLButtonElement>()
onMounted(() => {
  modal.value?.showModal()
  keep.value?.focus()
})
onBeforeUnmount(() => modal.value?.close())
</script>

<style scoped>
dialog { position: fixed; inset: 0; margin: auto; width: min(456px, 94vw); max-height: 95vh; padding: 24px; border: 0; border-radius: 8px; color: #172b4d; background: white; box-shadow: 0 8px 28px #091e422e, 0 1px 4px #091e4220; font-size: 14px; line-height: 20px; }
dialog::backdrop { background: #091e4261; }
h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 28px; }
p { margin: 10px 0 0; color: #44546f; overflow-wrap: anywhere; }
p[role=alert] { color: #ae2e24; }
fieldset { padding: 0; margin: 16px 0 0; border: 0; }
label { display: flex; cursor: pointer; align-items: center; gap: 12px; min-height: 36px; }
input { margin: 0; width: 16px; height: 16px; accent-color: #2563eb; }
input:checked + span { font-weight: 600; }
label span:last-child { margin-left: auto; color: #44546f; white-space: nowrap; }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
button { min-height: 36px; padding: 8px 16px; color: #44546f; font-weight: 600; border-radius: 4px; cursor: pointer; }
button:hover { background: #f1f3f4; }
.danger { background: #ae2e24; color: white; }
.danger:hover { background: #852117; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
</style>
