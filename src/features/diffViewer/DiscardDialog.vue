<template>
  <dialog ref="modal" aria-labelledby="discard-title" aria-describedby="discard-impact"
    @cancel.prevent="emit('cancel', 'escape')" @keydown.esc.stop>
    <h2 id="discard-title">{{ multiple ? 'Discard changes?' : 'Discard ' + scopedLabel + '?' }}</h2>
    <p id="discard-impact">
      <template v-if="multiple">Choose what to restore in “{{ title || 'Untitled diagram' }}”.</template>
      <template v-else>“{{ title || 'Untitled diagram' }}” will revert to its last saved version. This can’t be undone.</template>
    </p>
    <fieldset v-if="multiple && tab" aria-label="Changes to discard">
      <label>
        <input v-model="scope" type="radio" value="current_type" name="discard-scope">
        <strong>{{ tab.label }} only</strong>
        <span>{{ changeLabel(tab.count) }}</span>
        <small>{{ keepLabel }}</small>
      </label>
      <label>
        <input v-model="scope" type="radio" value="all" name="discard-scope">
        <strong>{{ result.title ? 'Entire document, including title' : 'All ' + result.tabs.length + ' tabs' }}</strong>
        <span>{{ changeLabel(result.count) }}</span>
        <small class="tabs">
          <span v-for="item in result.tabs" :key="item.key"><i :class="item.key" />{{ item.label }} {{ item.count ?? '–' }}</span>
        </small>
      </label>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer>
      <small v-if="multiple">This can’t be undone.</small>
      <button ref="keep" type="button" autofocus @click="emit('cancel', 'keep_changes')">Keep editing</button>
      <button type="button" data-testid="discard-confirm" class="danger" :disabled="disabled" @click="emit('confirm', scope)">
        {{ confirmLabel }}
      </button>
    </footer>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { changeLabel, type Comparison, type ReviewTab, type DiscardScope } from './document'

const props = defineProps<{ result: Comparison; tab?: ReviewTab; title?: string; error: string; disabled: boolean }>()
const emit = defineEmits<{
  cancel: [reason: 'keep_changes' | 'escape']
  confirm: [scope: DiscardScope]
}>()
const others = props.result.tabs.length - 1
const multiple = !!props.tab && (others > 0 || !!props.result.title)
const scope = ref<DiscardScope>(multiple ? 'current_type' : 'all')
const keepLabel = computed(() => {
  if (!others) return 'Keep the edited title.'
  const otherTabs = others === 1 ? 'the other tab' : 'the other ' + others + ' tabs'
  return 'Keep changes in ' + otherTabs + (props.result.title ? ' and the title.' : '.')
})
const scopedLabel = computed(() => {
  if (!props.tab) return 'the title change'
  const { count, label } = props.tab
  return (count === null ? '' : count + ' ') + label + (count === 1 ? ' change' : ' changes')
})
const confirmLabel = computed(() => {
  if (scope.value === 'current_type') return 'Discard ' + scopedLabel.value
  const count = props.result.count
  return (multiple ? 'Discard all ' : 'Discard ') + (count === null ? 'changes' : changeLabel(count))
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
dialog { position: fixed; inset: 0; margin: auto; width: min(536px, 94vw); max-height: 95vh; padding: 24px; border: 0; border-radius: 12px; color: #172b4d; background: white; box-shadow: 0 8px 28px #091e422e, 0 1px 4px #091e4220; font-size: 14px; line-height: 20px; }
dialog::backdrop { background: rgb(9 30 66 / 43%); backdrop-filter: blur(4px); }
h2 { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }
p { margin: 4px 0 0; color: #44546f; overflow-wrap: anywhere; }
p[role=alert] { color: #ae2e24; }
fieldset { display: grid; gap: 10px; padding: 0; margin: 18px 0 0; border: 0; }
label { display: grid; cursor: pointer; align-items: center; grid-template-columns: auto 1fr auto; gap: 4px 12px; padding: 12px 15px; border: 1px solid #d0d7e2; border-radius: 8px; }
label:has(:checked) { background: #eff6ff; border-color: #2563eb; box-shadow: inset 0 0 0 .5px #2563eb; }
input { margin: 0; width: 16px; height: 16px; accent-color: #155eef; }
strong { font-weight: 600; font-size: 15px; }
label > span { color: #44546f; font-size: 13px; }
input:checked ~ span { color: #0052cc; }
small { font-size: 13px; line-height: 18px; color: #62728a; grid-column: 2 / -1; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: space-between; color: #44546f; font-size: 12px; }
.tabs i { display: inline-block; margin-right: 6px; border-radius: 50%; width: 7px; height: 7px; }
.sequence { background: #0094d9; }
.mermaid { background: #ff3670; }
.plantuml { background: #b84800; }
.markdown { background: #6554c0; }
footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 20px; }
footer small { margin-right: auto; }
button { min-height: 36px; padding: 8px 10px; color: #44546f; font-weight: 500; border-radius: 5px; cursor: pointer; }
button:hover { background: #f1f3f4; }
.danger { background: #ae2e24; color: white; font-weight: 600; min-width: 218px; }
.danger:hover { background: #852117; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
</style>
