<template>
  <section class="version-source" :aria-label="fromVersion ? 'Version comparison' : 'Version source'">
    <header class="source-toolbar">
      <strong class="source-meta">{{ language }} · <template v-if="fromVersion">V{{ fromVersion }} → </template>V{{ version }}</strong>
      <button class="copy-button" type="button" @click="copyCode">
        <Square2StackIcon aria-hidden="true" /> Copy code
      </button>
    </header>
    <div ref="sourcePane" class="source-scroll" role="region" :aria-label="language + ' source code'" tabindex="0">
      <div class="source-lines" :style="{ '--digits': String(lines.length).length + 'ch' }">
        <div v-for="(line, i) in lines" :key="i" class="source-line" :data-edit="line.edit"
          :class="[line.kind, { active: line.edit != null && line.edit === activeEdit }]">
          <span class="line-number" aria-hidden="true">{{ line.kind === 'removed' ? '' : line.number }}</span>
          <span class="marker" :aria-label="line.kind">{{ line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : '' }}</span>
          <code><span v-if="line.accent" :class="line.accent">{{ line.prefix }}</span>{{ line.text }}</code>
        </div>
      </div>
    </div>
    <div role="status"><span v-if="copyStatus">{{ copyStatus }}</span></div>
  </section>
</template>

<script setup lang="ts">
import { Square2StackIcon } from '@heroicons/vue/24/outline'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { writeClipboard } from '@/utils/clipboard'
import { sourceLines, type SourceLine } from './versionChanges'

const props = defineProps<{
  code: string
  version: number
  language: string
  fromVersion?: number
  changes?: SourceLine[]
  activeEdit?: number
}>()
const emit = defineEmits<{ copied: [] }>()
const sourcePane = ref<HTMLElement>()
const copyStatus = ref('')
let copyAttempt = 0
let copyTimer: ReturnType<typeof setTimeout> | undefined

const lines = computed(() => {
  const plantUml = props.language.toLowerCase() === 'plantuml'
  return (props.changes ?? sourceLines(props.code)).map((line) => {
    const { text } = line
    let prefix = ''
    let accent = ''
    if (plantUml && !line.kind) {
      prefix = text.match(/^\s*(?:@(?:start|end)\w*|(?:participant|actor|boundary|control|entity|database|collections|queue)\b)/i)?.[0] ?? ''
      if (prefix) accent = 'directive'
      else if (/^[^:]*?(?:<-+|-+>)[^:]*:/.test(text)) {
        prefix = text.slice(0, text.indexOf(':'))
        accent = 'sequence-arrow'
      }
    }
    return { number: line.number, kind: line.kind, edit: line.edit, prefix, accent, text: text.slice(prefix.length) }
  })
})

function resetCopyStatus() {
  copyAttempt++
  clearTimeout(copyTimer)
  copyStatus.value = ''
}
async function copyCode() {
  resetCopyStatus()
  const attempt = copyAttempt
  const copied = await writeClipboard(props.code)
  if (attempt !== copyAttempt) return
  copyStatus.value = copied ? 'Code copied' : 'Could not copy code'
  if (copied) emit('copied')
  copyTimer = setTimeout(resetCopyStatus, 1500)
}
watch(() => [props.version, props.fromVersion, props.code], () => {
  resetCopyStatus()
  if (sourcePane.value) sourcePane.value.scrollTop = sourcePane.value.scrollLeft = 0
}, { flush: 'post' })
watch([sourcePane, () => props.activeEdit, () => props.changes], () => {
  if (props.activeEdit == null || props.activeEdit < 0) return
  sourcePane.value?.querySelector('[data-edit="' + props.activeEdit + '"]')?.scrollIntoView?.({ block: 'nearest' })
}, { flush: 'post' })
onBeforeUnmount(resetCopyStatus)
</script>

<style scoped>
.version-source { display: flex; flex-direction: column; margin: auto; width: min(100%, 790px); max-height: 100%; min-height: 0; position: relative; border: 1px solid var(--border); background: white; border-radius: 8px; overflow: hidden; }
.source-toolbar { display: flex; flex: 0 0 44px; padding: 0 12px 0 16px; align-items: center; justify-content: space-between; color: var(--secondary); background: #f7f8f9; border-bottom: 1px solid var(--border); }
.source-meta { font-weight: 600; }
.copy-button { padding: 0 8px; font-weight: 600; }
.source-scroll { min-height: 0; overflow: auto; }
.source-scroll:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
.source-lines { width: max-content; min-width: 100%; padding-block: 16px; font: 14px/30px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.source-line { display: grid; grid-template-columns: max(40px, calc(var(--digits) + 16px)) 32px 1fr; min-height: 30px; padding-right: 24px; }
.source-line code { color: inherit; font: inherit; white-space: pre; tab-size: 4; }
.line-number { text-align: right; font-size: 12px; color: #626f86; user-select: none; }
.marker { text-align: center; user-select: none; font-weight: 600; }
.directive { color: #5e4db2; }
.sequence-arrow { color: var(--blue); }
.added { color: #216e4e; background: #dcfff1; }
.removed { color: #ae2e24; background: #ffeceb; }
.active { box-shadow: inset 3px 0 var(--blue); }
[role=status] { position: absolute; bottom: 16px; align-self: center; pointer-events: none; }
[role=status] span { display: block; padding: 10px 20px; border-radius: 6px; color: white; background: #172b4d; }
</style>
