<template>
  <div
    ref="dialog"
    class="code-diff-overlay"
    :class="{ fullscreen }"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <section class="code-diff-dialog">
      <header class="dialog-header">
        <div class="heading">
          <h2 :title="fullscreen ? title : undefined">{{ title }}</h2>
          <p v-if="context" class="context" :title="fullscreen ? context : undefined">{{ context }}</p>
        </div>
        <div v-if="$slots.tabs" class="dialog-tabs"><slot name="tabs" /></div>
        <div class="header-actions">
          <nav v-if="blocks.length > 1" class="change-nav" aria-label="Changed sections">
            <button type="button" aria-label="Previous change" @click="navigate(-1)"><ArrowUpIcon /></button>
            <span aria-live="polite">{{ currentBlock + 1 }} / {{ blocks.length }}</span>
            <button type="button" aria-label="Next change" @click="navigate(1)"><ArrowDownIcon /></button>
          </nav>
          <button ref="closeButton" class="icon-button close-button" type="button" aria-label="Close" @click="close('close')"><XMarkIcon /></button>
        </div>
      </header>

      <main class="diff-body">
        <slot name="summary" />
        <div class="column-headings">
          <div><span class="column-label">{{ leftLabel }}</span></div>
          <div>
            <span class="column-label">{{ rightLabel }}</span>
            <div v-if="$slots['right-action']" class="right-action"><slot name="right-action" /></div>
          </div>
        </div>
        <slot name="comparison">
          <div class="code-columns" @mouseleave="hoveredBlock = null">
            <div ref="leftPane" data-testid="code-diff-left-pane" class="code-pane" :tabindex="fullscreen ? 0 : undefined" :role="fullscreen ? 'region' : undefined" :aria-label="fullscreen ? leftLabel : undefined" @scroll="syncScroll('left')">
              <div class="code-content" :style="leftCanvasStyle">
                <div v-for="row in rows" :key="`left-${row.index}`" :ref="(el) => setRowRef('left', row.index, el)"
                  class="code-row" :class="rowClasses(row, 'left')" @mouseenter="hoveredBlock = row.blockIndex">
                  <span class="line-number"><span class="change-marker">{{ row.originalPresent && row.hasChange ? '−' : '' }}</span><span>{{ row.originalLineNumber ?? '' }}</span></span><code>{{ displayLine(row.original) }}</code>
                </div>
              </div>
            </div>
            <div class="right-column">
              <div ref="rightPane" data-testid="code-diff-right-pane" class="code-pane" :tabindex="fullscreen ? 0 : undefined" :role="fullscreen ? 'region' : undefined" :aria-label="fullscreen ? rightLabel : undefined" @scroll="syncScroll('right')">
                <div class="code-content" :style="canvasStyle">
                  <div v-for="row in rows" :key="`right-${row.index}`" :ref="(el) => setRowRef('right', row.index, el)"
                    class="code-row" :class="rowClasses(row, 'right')" @mouseenter="hoveredBlock = row.blockIndex">
                    <span class="line-number"><span class="change-marker">{{ row.repairedPresent && row.hasChange ? '+' : '' }}</span><span>{{ row.repairedLineNumber ?? '' }}</span></span><code>{{ displayLine(row.repaired) }}</code>
                    <button v-if="canUndo && row.blockIndex !== null && blocks[row.blockIndex].startRow === row.index"
                      class="undo-change" type="button" data-testid="undo-change"
                      :aria-label="'Undo change ' + (row.blockIndex + 1) + ' of ' + blocks.length"
                      @focus="focusUndo(row.blockIndex)" @blur="focusedBlock = null"
                      @click="emit('undo', row.blockIndex)">Undo</button>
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
        </slot>
      </main>

      <footer class="dialog-footer">
        <button class="back-button" type="button" @click="close('back')">Back to editing</button>
        <slot name="feedback" />
        <button class="apply-button" type="button" :disabled="applying" @click="emit('apply')">{{ applyLabel }}</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue'
import { buildDiffRows, type AlignedDiff, type DiffBlock, type DiffRow } from './diffRows'

const props = withDefaults(defineProps<{
  originalCode: string
  repairedCode: string
  title?: string
  context?: string
  leftLabel?: string
  rightLabel?: string
  applyLabel?: string
  applying?: boolean
  fullscreen?: boolean
  alignedDiff?: AlignedDiff
  viewKey?: string
  canUndo?: boolean
}>(), {
  title: 'Review changes',
  context: '',
  leftLabel: 'Original code',
  rightLabel: 'Repaired code',
  applyLabel: 'Apply Code',
  applying: false,
  fullscreen: false,
})

type DismissSource = 'back' | 'escape' | 'close'
type ScrollSide = 'left' | 'right'
interface ViewPosition {
  original: string
  repaired: string
  top: number
  left: number
  block: number
  side: ScrollSide
}

const emit = defineEmits<{
  close: []
  apply: []
  undo: [index: number]
  navigate: [index: number]
  dismiss: [source: DismissSource]
  step: [direction: 'previous' | 'next', index: number]
}>()
const dialog = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const leftPane = ref<HTMLElement | null>(null)
const rightPane = ref<HTMLElement | null>(null)
const minimapTrack = ref<HTMLElement | null>(null)
const leftRows = new Map<number, Element>()
const rightRows = new Map<number, Element>()
const activeSide = ref<ScrollSide>('left')
const scrollRatio = ref(0)
const currentBlock = ref(0)
const hoveredBlock = ref<number | null>(null)
const focusedBlock = ref<number | null>(null)
const layout = shallowRef({ leftWidth: 0, rightWidth: 0, clientHeight: 0, scrollHeight: 0 })
let resizeObserver: ResizeObserver | undefined
let previousFocus: HTMLElement | null = null
let drag: { pointerId: number; y: number; scrollTop: number; scale: number } | null = null
let restoringView = false
const expectedScroll = new WeakMap<HTMLElement, { top: number; left: number }>()
const viewPositions = new Map<string, ViewPosition>()

const diff = computed(() => props.alignedDiff ?? buildDiffRows(props.originalCode, props.repairedCode))
const rows = computed(() => diff.value.rows)
const blocks = computed(() => diff.value.blocks)
const longestLine = computed(() => rows.value.reduce((max, row) => Math.max(max, row.original.length, row.repaired.length), 1))
const gutter = computed(() => props.canUndo ? 156 : 88)
const canvasStyle = computed(() => ({ minWidth: `calc(${longestLine.value}ch + ${gutter.value}px)` }))
const leftCanvasStyle = computed(() => {
  // The right pane shares its column with a dedicated minimap rail. Measure
  // the actual viewport delta so scrollbar gutters and other layout differences
  // are included. Short lines remain below the pane width.
  const spacer = Math.max(0, layout.value.leftWidth - layout.value.rightWidth)
  return { minWidth: `calc(${longestLine.value}ch + ${gutter.value + spacer}px)` }
})
const showMinimap = computed(() => layout.value.scrollHeight > layout.value.clientHeight + 1)
const viewportStyle = computed(() => {
  const { clientHeight, scrollHeight } = layout.value
  if (scrollHeight <= 0) return { top: '0%', height: '100%' }
  const height = Math.max(4, (clientHeight / scrollHeight) * 100)
  return { top: `${scrollRatio.value * (100 - height)}%`, height: `${height}%` }
})

function setRowRef(side: ScrollSide, index: number, element: Element | ComponentPublicInstance | null) {
  const map = side === 'left' ? leftRows : rightRows
  if (element instanceof Element) map.set(index, element)
  else map.delete(index)
}
function displayLine(value: string) { return value.replace(/\r?\n$/, '') || ' ' }
function rowClass(row: DiffRow, side: ScrollSide) {
  if (!row.hasChange) return ''
  const present = side === 'left' ? row.originalPresent : row.repairedPresent
  if (!present) return 'padding-row'
  return side === 'left' ? 'removed-row' : 'added-row'
}
function focusUndo(index: number) {
  hoveredBlock.value = null
  focusedBlock.value = index
}
function rowClasses(row: DiffRow, side: ScrollSide) {
  const block = props.canUndo && row.blockIndex !== null && row.blockIndex === (hoveredBlock.value ?? focusedBlock.value)
    ? blocks.value[row.blockIndex] : undefined
  return [rowClass(row, side), {
    'current-change': row.blockIndex === currentBlock.value,
    'undo-target': !!block,
    'undo-start': block?.startRow === row.index,
    'undo-end': block?.endRow === row.index,
  }]
}
function syncScroll(side: ScrollSide, force = false) {
  if (restoringView) return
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
function navigate(direction: -1 | 1) {
  if (!blocks.value.length) return
  const index = (currentBlock.value + direction + blocks.value.length) % blocks.value.length
  revealBlock(index)
  emit('navigate', index)
  emit('step', direction === -1 ? 'previous' : 'next', index)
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
function close(source: DismissSource) {
  emit('dismiss', source)
  emit('close')
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close('escape')
    return
  }
  if (event.key !== 'Tab' || !dialog.value) return
  const focusable = [...dialog.value.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')]
    .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[hidden], [inert], [aria-hidden="true"]'))
  const first = focusable[0]
  const last = focusable.at(-1)
  if (!first || !last) { event.preventDefault(); dialog.value.focus(); return }
  const focused = document.activeElement
  if (event.shiftKey && (focused === first || focused === dialog.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (focused === last || focused === dialog.value)) {
    event.preventDefault()
    first.focus()
  }
}
function refreshLayout() {
  const left = leftPane.value
  const right = rightPane.value
  layout.value = {
    leftWidth: left?.clientWidth ?? 0,
    rightWidth: right?.clientWidth ?? 0,
    clientHeight: right?.clientHeight ?? 0,
    scrollHeight: right?.scrollHeight ?? 0,
  }
  const activePane = activeSide.value === 'left' ? left : right
  if (activePane) updateScrollRatio(activePane)
}

function saveViewPosition(key: string, original: string, repaired: string) {
  const pane = activeSide.value === 'left' ? leftPane.value : rightPane.value
  if (!pane) return
  viewPositions.set(key, {
    original,
    repaired,
    top: pane.scrollTop,
    left: pane.scrollLeft,
    block: currentBlock.value,
    side: activeSide.value,
  })
}

function restoreViewPosition(key: string | undefined, original: string, repaired: string) {
  const saved = key === undefined ? undefined : viewPositions.get(key)
  const position = saved?.original === original && saved.repaired === repaired ? saved : undefined
  if (key !== undefined && !position) viewPositions.delete(key)
  currentBlock.value = position?.block ?? 0
  activeSide.value = position?.side ?? 'left'
  for (const pane of [leftPane.value, rightPane.value]) {
    if (!pane) continue
    pane.scrollTop = position?.top ?? 0
    pane.scrollLeft = position?.left ?? 0
    expectedScroll.set(pane, { top: pane.scrollTop, left: pane.scrollLeft })
  }
  const pane = activeSide.value === 'left' ? leftPane.value : rightPane.value
  if (pane) updateScrollRatio(pane)
  if (!position) revealBlock(0)
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  closeButton.value?.focus({ preventScroll: true })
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
  previousFocus?.focus({ preventScroll: true })
})
watch(diff, () => nextTick(refreshLayout))
watch([leftPane, rightPane], ([left, right], previous) => {
  for (const pane of previous) if (pane) resizeObserver?.unobserve(pane)
  for (const pane of [left, right]) if (pane) resizeObserver?.observe(pane)
  refreshLayout()
}, { flush: 'post' })
watch(
  [() => props.viewKey, () => props.originalCode, () => props.repairedCode],
  async ([key, original, repaired], [previousKey, previousOriginal, previousRepaired], onCleanup) => {
    if (key === undefined && previousKey === undefined) {
      restoringView = false
      return
    }
    if (previousKey !== undefined) {
      if (previousKey === key) viewPositions.delete(previousKey)
      else if (!restoringView) saveViewPosition(previousKey, previousOriginal, previousRepaired)
    }
    const focused = dialog.value?.contains(document.activeElement) ? document.activeElement : null
    let cancelled = false
    onCleanup(() => { cancelled = true })
    restoringView = true
    stopMinimapDrag()
    // Read the new scroll range after updating both the rows and the minimap.
    await nextTick()
    if (cancelled) return
    refreshLayout()
    await nextTick()
    if (cancelled) return
    // The rail changes the width used to equalize the two horizontal ranges.
    if ((rightPane.value?.clientWidth ?? 0) !== layout.value.rightWidth) {
      refreshLayout()
      await nextTick()
      if (cancelled) return
    }
    hoveredBlock.value = focusedBlock.value = null
    if (key === previousKey && props.canUndo) {
      // Keep the surrounding unchanged lines in place after an in-review edit.
      currentBlock.value = Math.min(currentBlock.value, Math.max(0, blocks.value.length - 1))
      const pane = activeSide.value === 'left' ? leftPane.value : rightPane.value
      if (pane) updateScrollRatio(pane)
    } else {
      restoreViewPosition(key, original, repaired)
    }
    restoringView = false
    if (focused?.matches('[data-testid="undo-change"]') && dialog.value) {
      const redo = dialog.value.querySelector<HTMLButtonElement>('[data-testid="redo-change"]')
      ;(redo ?? closeButton.value)?.focus({ preventScroll: true })
    } else if (focused && document.activeElement === document.body) {
      closeButton.value?.focus({ preventScroll: true })
    }
  },
)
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
.column-headings > div { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 0 18px; }
.column-headings > div + div { border-left: 1px solid #e6eaf0; }
.column-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.right-action { flex-shrink: 0; margin-left: auto; }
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

.code-diff-overlay.fullscreen { padding: 0; background: #fff; }
.fullscreen .code-diff-dialog { width: 100%; height: 100%; min-height: 0; border: 0; border-radius: 0; }
.fullscreen .dialog-header {
  display: grid;
  min-height: 96px;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: start;
  gap: 16px;
  padding: 20px 24px 24px;
}
.fullscreen .heading { min-width: 0; }
.fullscreen h2, .fullscreen .context { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fullscreen h2 { color: #172b4d; font-size: 20px; }
.fullscreen .context { margin-top: 3px; font-size: 12px; }
.fullscreen .dialog-tabs { min-width: 0; }
.fullscreen .header-actions { grid-column: 3; justify-self: end; gap: 4px; white-space: nowrap; }
.fullscreen .change-nav { gap: 12px; }
.fullscreen .change-nav button { width: 32px; height: 32px; border: 0; }
.fullscreen .change-nav button:hover { background: #f1f4f8; }
.fullscreen .close-button svg { width: 16px; height: 16px; }
.fullscreen .diff-body { margin: 0 24px 12px; }
.fullscreen .column-headings { grid-template-columns: repeat(2, minmax(0, 1fr)); color: #172b4d; font-size: 13px; }
.fullscreen .column-headings > div { padding: 0 16px; }
.fullscreen .code-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.fullscreen .right-column { border-left: 1px solid #e6eaf0; }
.fullscreen .code-pane:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.fullscreen .code-content { padding: 8px 0; }
.fullscreen .line-number { padding-left: 15px; }
.fullscreen .change-marker { order: 1; }
.fullscreen .removed-row code, .fullscreen .removed-row .change-marker { color: #ae2a19; }
.fullscreen .added-row code, .fullscreen .added-row .change-marker { color: #216e4e; }
.fullscreen .current-change { box-shadow: none; }
.fullscreen .current-change .line-number { box-shadow: inset 3px 0 #2563eb; }
.undo-change {
  position: sticky; right: 8px; margin: 1px 8px 1px auto; flex: 0 0 56px; height: 26px;
  opacity: 0; pointer-events: none; cursor: pointer; border: 1px solid #b7c6d9;
  border-radius: 4px; color: #0c66e4; background: white; font: 500 13px/18px system-ui, sans-serif;
}
.undo-target .undo-change, .undo-change:focus-visible { opacity: 1; pointer-events: auto; }
.undo-change:hover { background: #e9f2ff; }
.undo-change:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.undo-target { --edge: #579dff; --top: transparent; --bottom: transparent; }
.undo-start { --top: var(--edge); }
.undo-end { --bottom: var(--edge); }
.undo-target, .fullscreen .undo-target .line-number {
  box-shadow: inset 0 1px var(--top), inset 0 -1px var(--bottom);
}
.fullscreen .undo-target .line-number { border-left: 2px solid var(--edge); padding-left: 13px; }
.fullscreen .dialog-footer { padding: 9px 24px; }
.fullscreen .dialog-footer button { min-height: 36px; font-size: 14px; }

@media (max-width: 920px) {
  .fullscreen .dialog-header { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 16px; }
  .fullscreen .header-actions { grid-row: 1; grid-column: 2; }
  .fullscreen .dialog-tabs { grid-column: 1 / -1; overflow-x: auto; }
  .fullscreen .diff-body { margin-right: 16px; margin-left: 16px; }
  .fullscreen .dialog-footer { padding-right: 16px; padding-left: 16px; }
}
@media (max-width: 700px) { .code-diff-overlay { padding: 8px; } .code-diff-dialog { height: 100%; } .dialog-header { padding: 16px; } .column-headings > div { padding: 0 10px; } }
</style>
