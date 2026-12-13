<template>
  <div
    ref="dialog"
    class="code-diff-overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <section class="code-diff-dialog">
      <header class="dialog-header">
        <div class="heading">
          <h2>{{ title }}</h2>
          <p v-if="context" class="context">{{ context }}</p>
        </div>
        <div class="header-actions">
          <nav v-if="blocks.length > 1" class="change-nav" aria-label="Changed sections">
            <button type="button" aria-label="Previous change" @click="navigate(-1)"><ArrowUpIcon /></button>
            <span>{{ currentBlock + 1 }} / {{ blocks.length }}</span>
            <button type="button" aria-label="Next change" @click="navigate(1)"><ArrowDownIcon /></button>
          </nav>
          <button ref="closeButton" class="icon-button close-button" type="button" aria-label="Close" @click="close"><XMarkIcon /></button>
        </div>
      </header>

      <main class="diff-body">
        <div class="column-headings" aria-hidden="true">
          <div>{{ leftLabel }}</div><div>{{ rightLabel }}</div>
        </div>
        <div class="code-columns">
          <div ref="leftPane" data-testid="code-diff-left-pane" class="code-pane" @scroll="syncScroll('left')">
            <div class="code-content" :style="leftCanvasStyle">
              <div v-for="row in rows" :key="`left-${row.index}`" :ref="(el) => setRowRef('left', row.index, el)" class="code-row" :class="[rowClass(row, 'left'), row.blockIndex === currentBlock ? 'current-change' : '']">
                <span class="line-number"><span class="change-marker">{{ row.originalPresent && row.hasChange ? '−' : '' }}</span><span>{{ row.originalLineNumber ?? '' }}</span></span><code>{{ displayLine(row.original) }}</code>
              </div>
            </div>
          </div>
          <div class="right-column">
            <div ref="rightPane" data-testid="code-diff-right-pane" class="code-pane" @scroll="syncScroll('right')">
            <div class="code-content" :style="canvasStyle">
              <div v-for="row in rows" :key="`right-${row.index}`" :ref="(el) => setRowRef('right', row.index, el)" class="code-row" :class="[rowClass(row, 'right'), row.blockIndex === currentBlock ? 'current-change' : '']">
                <span class="line-number"><span class="change-marker">{{ row.repairedPresent && row.hasChange ? '+' : '' }}</span><span>{{ row.repairedLineNumber ?? '' }}</span></span><code>{{ displayLine(row.repaired) }}</code>
              </div>
            </div>
            </div>
            <div v-if="showMinimap" class="minimap" aria-label="Change map">
              <div ref="minimapTrack" data-testid="code-diff-minimap-track" class="minimap-track" @pointerdown="startMinimapDrag">
                <i v-for="block in blocks.filter((item) => item.hasRemoval)" :key="`removed-${block.index}`" class="minimap-tick removed-tick" :style="tickStyle(block)" />
                <i v-for="block in blocks.filter((item) => item.hasAddition)" :key="`added-${block.index}`" class="minimap-tick added-tick" :style="tickStyle(block)" />
                <button class="minimap-viewport" type="button" aria-label="Scroll through changes" :style="viewportStyle" @pointerdown.stop="startMinimapDrag" @keydown="scrollMap" />
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer class="dialog-footer">
        <button class="back-button" type="button" @click="close">Back to editing</button>
        <button class="apply-button" type="button" :disabled="applying" @click="emit('apply')">{{ applyLabel }}</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { buildDiffRows, type DiffBlock, type DiffRow } from './diffRows'

const props = withDefaults(defineProps<{
  originalCode: string
  repairedCode: string
  title?: string
  context?: string
  leftLabel?: string
  rightLabel?: string
  applyLabel?: string
  applying?: boolean
}>(), {
  title: 'Review changes',
  context: '',
  leftLabel: 'Original code',
  rightLabel: 'Repaired code',
  applyLabel: 'Apply Code',
  applying: false,
})

const emit = defineEmits<{ close: []; apply: []; navigate: [index: number] }>()
const dialog = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const leftPane = ref<HTMLElement | null>(null)
const rightPane = ref<HTMLElement | null>(null)
const minimapTrack = ref<HTMLElement | null>(null)
const leftRows = new Map<number, Element>()
const rightRows = new Map<number, Element>()
const activeSide = ref<'left' | 'right'>('left')
const scrollRatio = ref(0)
const currentBlock = ref(0)
const layoutVersion = ref(0)
let resizeObserver: ResizeObserver | undefined
let previousFocus: HTMLElement | null = null
let drag: { pointerId: number; y: number; scrollTop: number; scale: number } | null = null
const expectedScroll = new WeakMap<HTMLElement, { top: number; left: number }>()

const diff = computed(() => buildDiffRows(props.originalCode, props.repairedCode))
const rows = computed(() => diff.value.rows)
const blocks = computed(() => diff.value.blocks)
const canvasStyle = computed(() => {
  const longest = rows.value.reduce((max, row) => Math.max(max, row.original.length, row.repaired.length), 0)
  return { minWidth: `calc(${Math.max(1, longest)}ch + 88px)` }
})
const leftCanvasStyle = computed(() => {
  layoutVersion.value
  const longest = rows.value.reduce((max, row) => Math.max(max, row.original.length, row.repaired.length), 0)
  // The right pane shares its column with a dedicated minimap rail. Measure
  // the actual viewport delta so scrollbar gutters and other layout differences
  // are included. Short lines remain
  // below the pane width and do not create horizontal scrolling.
  const spacer = Math.max(0, (leftPane.value?.clientWidth ?? 0) - (rightPane.value?.clientWidth ?? 0))
  return { minWidth: `calc(${Math.max(1, longest)}ch + ${88 + spacer}px)` }
})
const showMinimap = computed(() => {
  layoutVersion.value
  const pane = rightPane.value
  return Boolean(pane && pane.scrollHeight > pane.clientHeight + 1)
})
const viewportStyle = computed(() => {
  layoutVersion.value
  const pane = rightPane.value
  if (!pane || pane.scrollHeight <= 0) return { top: '0%', height: '100%' }
  const height = Math.max(4, (pane.clientHeight / pane.scrollHeight) * 100)
  return { top: `${scrollRatio.value * (100 - height)}%`, height: `${height}%` }
})

function setRowRef(side: 'left' | 'right', index: number, element: Element | ComponentPublicInstance | null) {
  const map = side === 'left' ? leftRows : rightRows
  if (element instanceof Element) map.set(index, element)
  else map.delete(index)
}
function displayLine(value: string) { return value.replace(/\r?\n$/, '') || ' ' }
function rowClass(row: DiffRow, side: 'left' | 'right') {
  if (!row.hasChange) return ''
  const present = side === 'left' ? row.originalPresent : row.repairedPresent
  if (!present) return 'padding-row'
  return side === 'left' ? 'removed-row' : 'added-row'
}
function syncScroll(side: 'left' | 'right', force = false) {
  const source = side === 'left' ? leftPane.value : rightPane.value
  const target = side === 'left' ? rightPane.value : leftPane.value
  if (!source || !target) return
  if (!force) {
    const expected = expectedScroll.get(source)
    expectedScroll.delete(source)
    if (expected && Math.abs(source.scrollTop - expected.top) < 1 && Math.abs(source.scrollLeft - expected.left) < 1) return
  }
  activeSide.value = side
  target.scrollTop = source.scrollTop
  target.scrollLeft = source.scrollLeft
  expectedScroll.set(target, { top: target.scrollTop, left: target.scrollLeft })
  updateScrollRatio(source)
  updateCurrentBlock()
}
function updateScrollRatio(pane: HTMLElement) {
  const max = pane.scrollHeight - pane.clientHeight
  scrollRatio.value = max > 0 ? pane.scrollTop / max : 0
}
function updateCurrentBlock() {
  const pane = activeSide.value === 'left' ? leftPane.value : rightPane.value
  const map = activeSide.value === 'left' ? leftRows : rightRows
  if (!pane || !blocks.value.length) return
  const visibleTop = pane.scrollTop
  let closest = 0
  let distance = Infinity
  for (const block of blocks.value) {
    const row = map.get(block.startRow) as HTMLElement | undefined
    if (!row) continue
    const offset = Math.abs(row.offsetTop - visibleTop)
    if (offset < distance) { closest = block.index; distance = offset }
  }
  currentBlock.value = closest
}
function revealBlock(index: number) {
  const block = blocks.value[index]
  if (!block) return
  currentBlock.value = index
  const row = leftRows.get(block.startRow) as HTMLElement | undefined
  const left = leftPane.value
  if (!row || !left || !rightPane.value) return
  // Several changes can share the same scroll position near EOF. Navigation
  // chooses the block explicitly, so neither scroll echo may reselect it.
  const context = Math.min(2 * row.offsetHeight, left.clientHeight / 3)
  const top = Math.max(0, Math.min(row.offsetTop - context, left.scrollHeight - left.clientHeight))
  for (const pane of [left, rightPane.value]) {
    pane.scrollTop = top
    expectedScroll.set(pane, { top: pane.scrollTop, left: pane.scrollLeft })
  }
  updateScrollRatio(left)
}
function navigate(direction: number) {
  if (!blocks.value.length) return
  const index = (currentBlock.value + direction + blocks.value.length) % blocks.value.length
  revealBlock(index)
  emit('navigate', index)
}
function tickStyle(block: DiffBlock) {
  const count = Math.max(rows.value.length, 1)
  return { top: `${(block.startRow / count) * 100}%`, height: `${Math.max(0.7, ((block.endRow - block.startRow + 1) / count) * 100)}%` }
}
function startMinimapDrag(event: PointerEvent) {
  const track = minimapTrack.value
  const pane = rightPane.value
  if (!track || !pane || drag) return
  const rect = track.getBoundingClientRect()
  const thumbHeight = track.querySelector('.minimap-viewport')?.getBoundingClientRect().height ?? 0
  const travel = rect.height - thumbHeight
  if (travel <= 0) return
  const max = pane.scrollHeight - pane.clientHeight
  const scale = max / travel
  // A track click centres the thumb. Grabbing the thumb keeps the precise
  // pointer offset, including at the top and bottom of the scroll range.
  if (event.currentTarget === track) {
    pane.scrollTop = Math.max(0, Math.min(max, (event.clientY - rect.top - thumbHeight / 2) * scale))
    syncScroll('right', true)
  }
  drag = { pointerId: event.pointerId, y: event.clientY, scrollTop: pane.scrollTop, scale }
  track.setPointerCapture?.(event.pointerId)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopMinimapDrag)
  window.addEventListener('pointercancel', stopMinimapDrag)
}
function onPointerMove(event: PointerEvent) {
  const pane = rightPane.value
  if (!drag || !pane || event.pointerId !== drag.pointerId) return
  pane.scrollTop = drag.scrollTop + (event.clientY - drag.y) * drag.scale
  syncScroll('right', true)
}
function stopMinimapDrag() {
  drag = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopMinimapDrag)
  window.removeEventListener('pointercancel', stopMinimapDrag)
}
function scrollMap(event: KeyboardEvent) {
  const pane = rightPane.value
  if (!pane) return
  const offsets: Record<string, number> = {
    ArrowUp: -28, ArrowDown: 28, PageUp: -pane.clientHeight, PageDown: pane.clientHeight,
    Home: -pane.scrollHeight, End: pane.scrollHeight,
  }
  if (!(event.key in offsets)) return
  event.preventDefault()
  pane.scrollTop += offsets[event.key]
  syncScroll('right', true)
}
function close() { emit('close') }
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); close(); return }
  if (event.key !== 'Tab' || !dialog.value) return
  const focusable = [...dialog.value.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input, [tabindex]:not([tabindex="-1"])')]
  if (!focusable.length) { event.preventDefault(); dialog.value.focus(); return }
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}
function refreshLayout() { layoutVersion.value += 1 }

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  closeButton.value?.focus()
  revealBlock(0)
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(refreshLayout)
    if (leftPane.value) resizeObserver.observe(leftPane.value)
    if (rightPane.value) resizeObserver.observe(rightPane.value)
    if (dialog.value) resizeObserver.observe(dialog.value)
  }
  window.addEventListener('resize', refreshLayout)
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('resize', refreshLayout)
  stopMinimapDrag()
  previousFocus?.focus()
})
watch(() => [props.originalCode, props.repairedCode], () => nextTick(refreshLayout))
</script>

<style scoped>
.code-diff-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgb(15 23 42 / 42%); outline: none; }
.code-diff-dialog { display: flex; flex-direction: column; width: min(1120px, 100%); height: min(760px, 100%); min-height: 360px; overflow: hidden; border: 1px solid #dbe1e8; border-radius: 4px; background: #fff; color: #172033; }
.dialog-header { display: flex; flex: 0 0 auto; align-items: flex-start; justify-content: space-between; gap: 20px; padding: 22px 24px 18px; }
h2 { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
.context { margin: 5px 0 0; color: #667085; font-size: 13px; line-height: 20px; }
.icon-button { display: inline-flex; align-items: center; justify-content: center; border: 0; background: transparent; color: #667085; cursor: pointer; }
.icon-button:focus-visible, button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.close-button { width: 32px; height: 32px; border-radius: 6px; }
.close-button:hover { background: #f1f4f8; color: #172033; }
.close-button svg { width: 20px; height: 20px; }
.header-actions { display: flex; align-items: center; gap: 12px; }
.change-nav { display: inline-flex; align-items: center; gap: 6px; color: #667085; font-size: 12px; font-variant-numeric: tabular-nums; }
.change-nav button { display: inline-flex; width: 26px; height: 26px; align-items: center; justify-content: center; border: 1px solid #e1e6ed; border-radius: 5px; background: white; color: #475467; cursor: pointer; }
.change-nav svg { width: 15px; height: 15px; }
.diff-body { display: flex; min-height: 0; flex: 1 1 auto; flex-direction: column; }
.column-headings { display: grid; flex: 0 0 40px; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #e6eaf0; background: #fff; color: #667085; font-size: 12px; font-weight: 600; }
.column-headings > div { display: flex; align-items: center; padding: 0 18px; }
.column-headings > div + div { border-left: 1px solid #e6eaf0; }
.code-columns { display: grid; min-height: 0; flex: 1; grid-template-columns: 1fr 1fr; }
.code-pane { position: relative; min-width: 0; overflow: auto; scrollbar-gutter: stable; }
.code-pane + .code-pane { border-left: 1px solid #e6eaf0; }
.right-column { display: flex; min-width: 0; min-height: 0; }
.right-column > .code-pane { flex: 1; }
.code-content { padding: 12px 0; font-family: Menlo, Monaco, 'Fira Code', 'Roboto Mono', monospace; font-size: 12px; line-height: 28px; }
.code-row { display: flex; min-height: 28px; align-items: stretch; font-family: Menlo, Monaco, 'Fira Code', 'Roboto Mono', monospace; font-size: 12px; line-height: 28px; white-space: pre; color: #344054; }
.code-row { min-width: 100%; }
.line-number { position: sticky; left: 0; z-index: 1; display: inline-flex; width: 64px; flex: 0 0 64px; justify-content: space-between; padding: 0 12px 0 8px; background: #fff; color: #98a2b3; text-align: right; user-select: none; }
.change-marker { color: #667085; }
.code-row code { display: block; min-width: 0; padding-right: 24px; font: inherit; }
.removed-row { background: #fff2f0; }
.added-row { background: #ecfdf3; }
.removed-row .line-number { background: #fff2f0; }
.added-row .line-number { background: #ecfdf3; }
.padding-row, .padding-row .line-number { background: #f2f4f7; }
.current-change { box-shadow: inset 0 1px #60a5fa, inset 0 -1px #60a5fa; }
.minimap { display: flex; width: 40px; flex: 0 0 40px; align-items: stretch; padding: 8px 4px; }
.minimap-track { position: relative; width: 100%; height: 100%; touch-action: none; border-radius: 4px; background: rgb(148 163 184 / 12%); cursor: pointer; }
.minimap-tick { position: absolute; min-height: 2px; pointer-events: none; }
.removed-tick { left: 0; width: 48%; background: #fca5a5; }
.added-tick { right: 0; width: 48%; background: #86efac; }
.minimap-viewport { position: absolute; left: 0; width: 100%; min-height: 18px; padding: 0; border: 1px solid #3b82f6; border-radius: 3px; background: rgb(59 130 246 / 18%); cursor: grab; }
.minimap-viewport:active { cursor: grabbing; }
.dialog-footer { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 24px; border-top: 1px solid #e6eaf0; background: #fff; }
.dialog-footer button { min-height: 38px; padding: 0 16px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; }
.back-button { padding-left: 0 !important; border: 0; background: transparent; color: #475467; }
.back-button:hover { color: #172033; }
.apply-button { border: 1px solid #2563eb; background: #2563eb; color: white; }
.apply-button:hover { background: #1d4ed8; }
.apply-button:disabled { cursor: wait; opacity: .6; }
@media (max-width: 700px) { .code-diff-overlay { padding: 8px; } .code-diff-dialog { height: 100%; } .dialog-header { padding: 16px; } .column-headings > div { padding: 0 10px; } }
</style>
