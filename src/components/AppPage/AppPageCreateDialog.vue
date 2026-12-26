<template>
  <div class="overlay" data-testid="app-page-create-overlay" @click.self="close('overlay')">
    <div
      ref="dialog"
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-page-create-title"
      :style="{ top: `${top}px` }"
      data-testid="app-page-create-dialog"
      @keydown.esc="close('escape')"
    >
      <div class="dialog__head">
        <h2 id="app-page-create-title">Create a diagram</h2>
        <button ref="closeButton" type="button" class="icon-btn" aria-label="Close" @click="close('close_button')">×</button>
      </div>
      <p>ZenUML diagrams live on Confluence pages. Open the page where you want the diagram, then insert it there.</p>
      <ol class="steps">
        <li><span>1</span>Open any page and click Edit.</li>
        <li><span>2</span>Type <code>/zenuml</code>, or choose + → ZenUML.</li>
        <li><span>3</span>Pick a type, paste an example below, and publish.</li>
      </ol>

      <div class="eyebrow">Examples</div>
      <div class="tabs" role="tablist" aria-label="Example type">
        <button
          v-for="e in CREATE_EXAMPLES"
          :key="e.key"
          type="button"
          role="tab"
          class="tab"
          :class="{ 'tab--active': e.key === current.key }"
          :aria-selected="e.key === current.key ? 'true' : 'false'"
          :data-testid="`app-page-create-tab-${e.key}`"
          @click="select(e.key)"
        >{{ e.label }}</button>
      </div>

      <div class="example" role="tabpanel" :data-testid="`app-page-create-example-${current.key}`">
        <div class="example__text">
          <div class="example__title">{{ current.title }}</div>
          <pre v-if="current.source" class="example__source">{{ current.source }}</pre>
          <p v-else class="muted">{{ current.note }}</p>
        </div>
        <img v-if="current.image" class="example__image" :src="current.image" :alt="`${current.title} example`" @load="place" />
      </div>

      <div class="dialog__actions">
        <button
          v-if="current.source"
          type="button"
          class="btn btn--secondary"
          data-testid="app-page-copy-example"
          @click="copy"
        >{{ copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Select and copy' : 'Copy example' }}</button>
        <button type="button" class="btn btn--subtle" data-testid="app-page-watch-video" @click="emit('watch-video')">Watch 1-minute video</button>
        <button type="button" class="btn btn--primary dialog__done" data-testid="app-page-create-done" @click="close('done')">Got it</button>
      </div>
      <p class="muted small">Nothing is added to a page from here.</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { writeClipboard } from '@/utils/clipboard'
import { dialogTop } from './dialogPlacement'
import { CREATE_EXAMPLES, type CreateExample, type CreateExampleKey } from './appPageExamples'

// Option A of the design (Figma 06): explain where diagrams live, give an
// example per type, and write nothing. A diagram is created in the page
// editor, where the user already has a page and permission to edit it.

export type CreateDialogCloseSource = 'done' | 'close_button' | 'escape' | 'overlay'

const props = withDefaults(defineProps<{ initialType?: CreateExampleKey; anchorTop?: number }>(), {
  initialType: 'sequence',
  anchorTop: 24,
})

const emit = defineEmits<{
  (e: 'close', source: CreateDialogCloseSource): void
  (e: 'tab', example: CreateExample): void
  (e: 'copy', example: CreateExample, ok: boolean): void
  (e: 'watch-video'): void
}>()

const selected = ref<CreateExampleKey>(props.initialType)
const current = computed(() => CREATE_EXAMPLES.find((e) => e.key === selected.value) ?? CREATE_EXAMPLES[0])
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const dialog = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLElement | null>(null)

// Placement rules: dialogPlacement.ts. The height is known only once rendered.
const top = ref(dialogTop(props.anchorTop, 0))

// Again whenever the height changes: another tab, or its picture loading.
function place() {
  top.value = dialogTop(props.anchorTop, dialog.value?.offsetHeight ?? 0)
}

onMounted(async () => {
  await nextTick()
  place()
  await nextTick()
  dialog.value?.scrollIntoView?.({ block: 'nearest' })
  closeButton.value?.focus()
})

function select(key: CreateExampleKey) {
  if (key === selected.value) return
  selected.value = key
  copyState.value = 'idle'
  emit('tab', current.value)
  void nextTick(place)
}

async function copy() {
  if (!current.value.source) return
  const ok = await writeClipboard(current.value.source)
  copyState.value = ok ? 'copied' : 'failed'
  emit('copy', current.value, ok)
}

function close(source: CreateDialogCloseSource) {
  emit('close', source)
}
</script>

<style scoped>
/* Fixed: covers the whole app iframe, body margins included (dialogPlacement.ts). */
.overlay { position: fixed; inset: 0; background: rgba(9, 30, 66, 0.54); z-index: 10; }
.dialog {
  position: absolute; left: 50%; transform: translateX(-50%);
  width: min(680px, calc(100% - 32px)); box-sizing: border-box;
  background: #fff; border-radius: 8px; padding: 24px; box-shadow: 0 8px 24px rgba(9, 30, 66, 0.25);
}
.dialog__head { display: flex; justify-content: space-between; align-items: center; }
.dialog__head h2 { font-size: 20px; font-weight: 600; line-height: 28px; margin: 0; }
.icon-btn { border: 0; background: none; font-size: 22px; line-height: 1; cursor: pointer; color: var(--ap-text-low); padding: 4px 8px; border-radius: 4px; }
.icon-btn:hover { background: var(--ap-bg-subtle); }
.steps { list-style: none; padding: 0; margin: 12px 0 20px; display: grid; gap: 8px; }
.steps li { display: flex; align-items: center; gap: 12px; }
.steps span {
  display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%;
  background: #E9F2FF; color: var(--ap-primary); font-size: 12px; font-weight: 600; flex-shrink: 0;
}
.steps code { background: var(--ap-bg-subtle); padding: 0 4px; border-radius: 3px; }
.eyebrow { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ap-text-low); margin-bottom: 8px; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px; }
.tab { border: 0; background: none; padding: 6px 12px; border-radius: 4px; cursor: pointer; font: inherit; color: var(--ap-text-high); }
.tab:hover { background: var(--ap-bg-subtle); }
.tab--active, .tab--active:hover { background: var(--ap-primary); color: #fff; }
.example {
  display: grid; grid-template-columns: 1fr minmax(0, 220px); gap: 16px; align-items: start;
  border: 1px solid var(--ap-hairline); border-radius: 6px; background: var(--ap-bg-subtle); padding: 16px; min-height: 140px;
}
.example__title { font-size: 12px; font-weight: 600; color: var(--ap-text-low); margin-bottom: 6px; }
.example__source { margin: 0; font-size: 12px; line-height: 18px; white-space: pre-wrap; color: #18794E; /* Radix green11 */ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.example__image { width: 100%; height: auto; border-radius: 4px; background: #fff; }
.dialog__actions { display: flex; align-items: center; gap: 8px; margin-top: 16px; }
.dialog__done { margin-left: auto; }
.small { font-size: 12px; margin: 12px 0 0; }
@media (max-width: 640px) {
  .example { grid-template-columns: 1fr; }
  .dialog__actions { flex-wrap: wrap; }
}
</style>
