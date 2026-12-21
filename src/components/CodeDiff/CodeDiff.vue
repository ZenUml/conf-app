<template>
  <div
    ref="dialog"
    class="code-diff-overlay"
    :class="{ 'read-only': readOnly, 'has-preview': !!$slots.preview }"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    tabindex="-1"
    @keydown="onKeydown"
    @pointerdown="startRange"
    @pointerover="extendRange"
  >
    <section class="code-diff-dialog" :class="{ compact: readOnly && !rows.length && !$slots.comparison }">
      <header class="dialog-header">
        <div class="heading">
          <h2 :title="readOnly ? title : undefined"><slot name="titleIcon" />{{ title }}</h2>
          <p v-if="context" class="context" :aria-live="readOnly ? 'polite' : undefined" :title="readOnly ? context + contextSuffix : undefined">
            <span>{{ context }}</span>{{ contextSuffix }}
          </p>
        </div>
        <div v-if="$slots.tabs" class="dialog-tabs"><slot name="tabs" /></div>
        <div class="header-actions">
          <slot name="header-actions" />
          <nav v-if="!readOnly && !previewActive && blocks.length > 1" class="change-nav" aria-label="Changed sections">
            <button type="button" aria-label="Previous change" @click="navigate(-1)"><ArrowUpIcon /></button>
            <span aria-live="polite">{{ currentBlock + 1 }} / {{ blocks.length }}</span>
            <button type="button" aria-label="Next change" @click="navigate(1)"><ArrowDownIcon /></button>
          </nav>
          <button ref="closeButton" class="icon-button close-button" type="button" aria-label="Close" @click="close('close')"><XMarkIcon /></button>
        </div>
      </header>

      <slot v-if="previewActive" name="preview" />
      <main v-show="!previewActive" :inert="previewActive || undefined" class="diff-body">
        <slot name="summary" />
        <div class="column-headings">
          <div><span class="column-label">{{ leftLabel }}</span></div>
          <div>
            <span class="column-label">{{ rightLabel }}</span>
            <span v-if="selectionLabel" role="status" class="selected-lines">·&nbsp; {{ selectionLabel }}</span>
            <slot name="column-actions" />
          </div>
        </div>
        <slot name="document-title" />
        <slot name="comparison">
          <div v-if="!readOnly || rows.length" class="code-columns">
            <div ref="leftPane" data-testid="code-diff-left-pane" class="code-pane" :tabindex="readOnly ? 0 : undefined" :role="readOnly ? 'region' : undefined" :aria-label="readOnly ? leftLabel : undefined" @scroll="syncScroll('left')">
              <div class="code-content" :style="leftCanvasStyle">
                <div v-for="row in rows" :key="`left-${row.index}`" :ref="(el) => setRowRef('left', row.index, el)"
                  :data-diff-row="canRevert ? row.index : undefined" class="code-row" :class="rowClasses(row, 'left')">
                  <span class="line-number"><span class="change-marker">{{ row.originalPresent && row.hasChange ? '−' : '' }}</span><span>{{ row.originalLineNumber ?? '' }}</span></span>
                  <code v-if="highlights.has(row.index)"><span v-for="(part, i) in highlights.get(row.index)?.left"
                    :key="i" :class="{ 'changed-text': part.added || part.removed }">{{ part.value }}</span></code>
                  <code v-else>{{ displayLine(row.original) }}</code>
                </div>
              </div>
            </div>
            <div class="right-column">
              <div ref="rightPane" data-testid="code-diff-right-pane" class="code-pane" :tabindex="readOnly ? 0 : undefined" :role="readOnly ? 'region' : undefined" :aria-label="readOnly ? rightLabel : undefined" @scroll="syncScroll('right')">
                <div class="code-content" :style="canvasStyle">
                  <div v-for="row in rows" :key="`right-${row.index}`" :ref="(el) => setRowRef('right', row.index, el)"
                    :data-diff-row="canRevert ? row.index : undefined" class="code-row" :class="rowClasses(row, 'right')">
                    <span class="line-number"><span class="change-marker">{{ row.repairedPresent && row.hasChange ? '+' : '' }}</span><span>{{ row.repairedLineNumber ?? '' }}</span></span>
                    <code v-if="highlights.has(row.index)"><span v-for="(part, i) in highlights.get(row.index)?.right"
                      :key="i" :class="{ 'changed-text': part.added || part.removed }">{{ part.value }}</span></code>
                    <code v-else>{{ displayLine(row.repaired) }}</code>
                    <span v-if="actions[row.index]" class="row-action">
                      <button type="button" :data-testid="'review-undo-' + row.index" :disabled="applying"
                        :aria-label="actions[row.index].description"
                        :title="actions[row.index].description"
                        :class="{ expanded: actions[row.index].selected || actions[row.index].indexes.length > 1 }"
                        @keydown="moveRange($event, row.index)" @click="revert(row.index)">
                        <ArrowUturnLeftIcon /><span>{{ actions[row.index].label }}</span>
                      </button>
                    </span>
                  </div>
                </div>
              </div>
              <div v-if="showMinimap" class="minimap" role="group" aria-label="Change map" @wheel="wheelMap">
                <div ref="minimapTrack" data-testid="code-diff-minimap-track" class="minimap-track" @pointerdown="startMinimapDrag">
                  <template v-if="readOnly">
                    <button v-for="mark in markers" :key="mark.index" type="button"
                      class="change-marker-button" :class="{ 'hint-below': mark.hintBelow }" :style="mark.style"
                      :aria-label="mark.label" @pointerdown.stop="startMinimapDrag"
                      @click="jumpToMarker($event, mark.index)">
                      <i v-if="mark.hasRemoval" class="removed-tick" />
                      <i v-if="mark.hasAddition" class="added-tick" />
                    </button>
                  </template>
                  <template v-else>
                    <i v-for="block in blocks.filter((item) => item.hasRemoval)" :key="`removed-${block.index}`" class="minimap-tick removed-tick" :style="tickStyle(block)" />
                    <i v-for="block in blocks.filter((item) => item.hasAddition)" :key="`added-${block.index}`" class="minimap-tick added-tick" :style="tickStyle(block)" />
                  </template>
                  <button class="minimap-viewport" type="button" aria-label="Scroll through changes" :style="viewportStyle" @pointerdown.stop="startMinimapDrag" @keydown="scrollMap" />
                </div>
              </div>
            </div>
          </div>
        </slot>
      </main>

      <footer v-if="!readOnly" class="dialog-footer">
        <button v-if="!$slots.preview" class="back-button" type="button" @click="close('back')">Back to editing</button>
        <slot name="feedback" />
        <button class="apply-button" type="button" :disabled="applying" @click="emit('apply')">{{ applyLabel }}</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ArrowUturnLeftIcon, ArrowDownIcon, ArrowUpIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue'
import { diffWordsWithSpace } from 'diff'
import { useRevertSelection } from './useRevertSelection'
import { buildDiffRows, type AlignedDiff, type DiffBlock, type DiffRow } from './diffRows'

const props = withDefaults(defineProps<{
  originalCode: string
  repairedCode: string
  title?: string
  context?: string
  contextSuffix?: string
  leftLabel?: string
  rightLabel?: string
  applyLabel?: string
  applying?: boolean
  readOnly?: boolean
  previewActive?: boolean
  alignedDiff?: AlignedDiff
  viewKey?: string
  canRevert?: boolean
}>(), {
  title: 'Review changes',
  context: '',
  contextSuffix: '',
  leftLabel: 'Original code',
  rightLabel: 'Repaired code',
  applyLabel: 'Apply Code',
  applying: false,
  readOnly: false,
  canRevert: false,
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
  revert: [indexes: number[]]
  close: []
  apply: []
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
// Word-level accents supplement the row colors. Keep large replacements
// on the bounded line diff instead of running another expensive comparison.
const highlights = computed(() => {
  type Parts = ReturnType<typeof diffWordsWithSpace>
  const result = new Map<number, { left: Parts; right: Parts }>()
  if (!props.readOnly) return result
  for (const row of rows.value) {
    if (!row.hasChange || !row.originalPresent || !row.repairedPresent ||
        row.original.length + row.repaired.length > 1024) continue
    const parts = diffWordsWithSpace(displayLine(row.original), displayLine(row.repaired), { maxEditLength: 32 })
    if (parts?.some(p => !p.added && !p.removed && p.value.trim())) {
      result.set(row.index, { left: parts.filter(p => !p.added), right: parts.filter(p => !p.removed) })
    }
  }
  return result
})
const { selected, selectionLabel, actions, startRange, extendRange, clearRange, moveRange } =
  useRevertSelection(diff, rightPane, () => props.canRevert)
function revert(index: number) {
  const action = actions.value[index]
  if (!action || props.applying) return
  clearRange()
  emit('revert', action.indexes)
  nextTick(() => {
    if (document.activeElement === document.body) rightPane.value?.focus({ preventScroll: true })
  })
}
// Match the sticky line-number column plus the code's end padding.
const gutter = computed(() => props.canRevert ? 240 : props.readOnly ? 100 : 88)
const canvasStyle = computed(() => ({ minWidth: `calc(${longestLine.value}ch + ${gutter.value}px)` }))
const leftCanvasStyle = computed(() => {
  // The right pane shares its column with a dedicated minimap rail. Measure
  // the actual viewport delta so scrollbar gutters and other layout differences
  // are included. Short lines remain below the pane width.
  const spacer = Math.max(0, layout.value.leftWidth - layout.value.rightWidth)
  return { minWidth: `calc(${longestLine.value}ch + ${gutter.value + spacer}px)` }
})
const showMinimap = computed(() => layout.value.clientHeight > 0 &&
  layout.value.scrollHeight > layout.value.clientHeight + 1 && (!props.readOnly || blocks.value.length > 0))

// Use aligned rows for positions, but the source line numbers users see for labels.
// A deletion only exists on the left. A replacement can have different lengths.
const markers = computed(() => {
  const height = layout.value.clientHeight
  const unit = height / Math.max(1, rows.value.length)
  return blocks.value.map(block => {
    const { index, startRow, endRow, hasAddition, hasRemoval } = block
    const kind = hasAddition ? (hasRemoval ? 'Modified' : 'Added') : 'Deleted'
    const field = hasAddition ? 'repairedLineNumber' : 'originalLineNumber'
    const first = rows.value[startRow][field]
    let last = endRow
    while (last > startRow && rows.value[last][field] === null) last--
    const line = last === startRow ? 'Line ' + first : 'Lines ' + first + '–' + rows.value[last][field]
    const size = Math.min(height, Math.max(4, (endRow - startRow + 1) * unit))
    const top = Math.max(0, Math.min(height - size, (startRow + endRow + 1) * unit / 2 - size / 2))
    // Expand sparse ticks into easy targets without covering adjacent changes.
    const gapBefore = startRow - (blocks.value[index - 1]?.endRow ?? -1) - 1
    const gapAfter = (blocks.value[index + 1]?.startRow ?? rows.value.length) - endRow - 1
    const above = Math.max(0, Math.min(9, top, gapBefore * unit / 2 - 2))
    const below = Math.max(0, Math.min(9, height - top - size, gapAfter * unit / 2 - 2))
    return { index, hasAddition, hasRemoval, label: line + ' · ' + kind, hintBelow: top < 48,
      style: { top: top - above + 'px', height: size + above + below + 'px', paddingBlock: above + 'px ' + below + 'px' } }
  })
})
const viewportStyle = computed(() => {
  const { clientHeight, scrollHeight } = layout.value
  if (scrollHeight <= 0) return { top: '0%', height: '100%' }
  const minimum = props.readOnly ? Math.min(100, 18 / clientHeight * 100) : 4
  const height = Math.max(minimum, (clientHeight / scrollHeight) * 100)
  return { top: `${scrollRatio.value * (100 - height)}%`, height: `${height}%` }
})

function setRowRef(side: ScrollSide, index: number, element: Element | ComponentPublicInstance | null) {
  const map = side === 'left' ? leftRows : rightRows
  if (element instanceof Element) map.set(index, element)
  else map.delete(index)
}
function displayLine(value: string) { return value.replace(/\r?\n$/, '') || ' ' }
function rowClass(row: DiffRow, side: ScrollSide) {
  if (side === 'right' && selected.value.has(row.index)) return 'selected-row'
  if (!row.hasChange) return ''
  const present = side === 'left' ? row.originalPresent : row.repairedPresent
  if (!present) return 'padding-row'
  return side === 'left' ? 'removed-row' : 'added-row'
}
function rowClasses(row: DiffRow, side: ScrollSide) {
  return [rowClass(row, side), { 'current-change': !props.readOnly && row.blockIndex === currentBlock.value }]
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
  if (!props.readOnly) updateCurrentBlock()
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
function revealBlock(index: number, center = false) {
  const block = blocks.value[index]
  if (!block) return
  currentBlock.value = index
  const row = leftRows.get(block.startRow) as HTMLElement | undefined
  const left = leftPane.value
  if (!row || !left || !rightPane.value) return
  // Several changes can share the same scroll position near EOF. Navigation
  // chooses the block explicitly, so neither scroll echo may reselect it.
  const blockHeight = (block.endRow - block.startRow + 1) * row.offsetHeight
  const context = center ? Math.max(0, (left.clientHeight - blockHeight) / 2)
    : Math.min(2 * row.offsetHeight, left.clientHeight / 3)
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
let dragged = false
function jumpToMarker(event: MouseEvent, index: number) {
  if (event.detail && dragged) return
  revealBlock(index, true)
}
function wheelMap(event: WheelEvent) {
  if (!props.readOnly || !rightPane.value || event.ctrlKey || !event.deltaY) return
  event.preventDefault()
  const unit = event.deltaMode === 1 ? 34 : event.deltaMode === 2 ? rightPane.value.clientHeight : 1
  rightPane.value.scrollTop += event.deltaY * unit
  syncScroll('right', true)
}
function startMinimapDrag(event: PointerEvent) {
  const track = minimapTrack.value
  const pane = rightPane.value
  if (!track || !pane || drag || event.button > 0) return
  dragged = false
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
  // Capture on the original button so a stationary press still produces a click.
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture?.(event.pointerId)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopMinimapDrag)
  window.addEventListener('pointercancel', stopMinimapDrag)
}
function onPointerMove(event: PointerEvent) {
  const pane = rightPane.value
  if (!drag || !pane || event.pointerId !== drag.pointerId) return
  if (Math.abs(event.clientY - drag.y) > 3) dragged = true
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
  const line = props.readOnly ? 34 : 28
  const offsets: Record<string, number> = {
    ArrowUp: -line, ArrowDown: line, PageUp: -pane.clientHeight, PageDown: pane.clientHeight,
    Home: -pane.scrollHeight, End: pane.scrollHeight,
  }
  if (!(event.key in offsets)) return
  event.preventDefault()
  pane.scrollTop = Math.max(0, Math.min(pane.scrollHeight - pane.clientHeight, pane.scrollTop + offsets[event.key]))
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
    if (selected.value.size) {
      clearRange()
      rightPane.value?.focus({ preventScroll: true })
      return
    }
    close('escape')
    nextTick(() => {
      if (document.activeElement === document.body) rightPane.value?.focus({ preventScroll: true })
    })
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
  refreshLayout()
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
watch(() => props.previewActive, async active => {
  if (active) return
  await nextTick()
  refreshLayout()
  revealBlock(currentBlock.value)
})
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
      if (previousKey === key && props.canRevert) saveViewPosition(key, original, repaired)
      else if (previousKey === key) viewPositions.delete(previousKey)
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
    restoreViewPosition(key, original, repaired)
    restoringView = false
    if (focused && document.activeElement === document.body) {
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
.has-preview { z-index: 10010; }
.has-preview .code-diff-dialog { height: min(680px, 100%); border-radius: 12px; box-shadow: 0 12px 36px #091e4240; }
.has-preview .dialog-header { align-items: center; gap: 16px; padding: 16px 22px; border-bottom: 1px solid #dbe1e8; }
.has-preview .heading { min-width: 0; margin-right: auto; }
.has-preview h2 { display: flex; gap: 8px; align-items: center; font-size: 20px; color: #172b4d; }
.has-preview .context { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; color: #42526e; }
.has-preview .apply-button { margin-left: auto; min-width: 128px; }

.code-diff-overlay.read-only {
  background: rgb(9 30 66 / 43%);
  backdrop-filter: blur(4px);
  overscroll-behavior: contain;
}
.read-only .code-diff-dialog {
  height: min(544px, 100%);
  min-height: 0;
  border: 0;
  border-radius: 12px;
  box-shadow: 0 12px 36px -4px rgb(9 30 66 / 19%), 0 2px 6px rgb(9 30 66 / 14%);
}
.read-only .code-diff-dialog.compact { width: min(760px, 100%); height: auto; max-height: 100%; }
.read-only .compact .diff-body { padding-bottom: 16px; overflow: auto; }
.read-only .dialog-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 16px 24px 18px;
}
.read-only .dialog-header:not(:has(.dialog-tabs)) { grid-template-columns: minmax(0, 1fr) auto; }
.read-only .heading { min-width: 0; }
.read-only h2, .read-only .context span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.read-only h2 { color: #172b4d; font-size: 20px; line-height: 28px; }
.read-only .context { display: flex; gap: 4px; margin-top: 2px; color: #44546f; white-space: nowrap; }
.read-only .header-actions { grid-column: -2; justify-self: end; align-self: start; }
.read-only .close-button { width: 36px; height: 36px; color: #44546f; }
.read-only .column-headings {
  border-top: 1px solid #dfe1e6;
  border-bottom-color: #dfe1e6;
  color: #44546f;
  font-size: 13px;
  background: #f7f8fa;
}
.read-only .column-headings > div { padding: 0 24px; }
.read-only .code-columns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.read-only .right-column { border-left: 1px solid #dfe1e6; }
.read-only .code-pane { overscroll-behavior: contain; scrollbar-gutter: auto; }
.read-only .code-columns:has(.minimap) .code-pane::-webkit-scrollbar { width: 0; height: 8px; }
.read-only .code-columns:has(.minimap) .code-pane::-webkit-scrollbar-thumb { background: #c5d1e4; border-radius: 4px; }
.read-only .minimap { width: 22px; flex-basis: 22px; padding: 0; background: #f7f8fa; border-left: 1px solid #dfe1e6; }
.read-only .minimap-track { background: transparent; border-radius: 0; }
.read-only .minimap-viewport { left: 2px; width: 16px; background: #c5d1e4; border: 0; border-radius: 4px; }
.read-only .minimap-viewport:hover, .read-only .minimap-viewport:active { background: #a7b8d2; }
.change-marker-button { position: absolute; z-index: 1; display: flex; gap: 2px; width: 100%; justify-content: center; padding-inline: 3px 4px; cursor: pointer; box-sizing: border-box; }
.change-marker-button i { position: static; flex: 1; border-radius: 1px; pointer-events: none; }
.change-marker-button .removed-tick { background: #d34636; }
.change-marker-button .added-tick { background: #128458; }
.change-marker-button:is(:hover, :focus-visible) { z-index: 2; }
.change-marker-button:is(:hover, :focus-visible)::after {
  content: attr(aria-label); position: absolute; right: calc(100% + 8px); bottom: calc(100% + 8px);
  padding: 5px 12px; border-radius: 6px; background: #172b4d; color: #fff; white-space: nowrap;
  font-size: 13px; font-weight: 500; line-height: 20px; pointer-events: none;
}
.change-marker-button.hint-below::after { bottom: auto; top: min(calc(100% + 8px), 40px); }
.read-only .code-pane:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.read-only .code-content { padding: 18px 0; font-size: 14px; }
.read-only .code-row { font-size: 14px; line-height: 34px; min-height: 34px; color: #344563; }
.read-only .line-number { flex-basis: 76px; padding: 0 16px 0 8px; color: #62728a; font-size: 12px; }
.read-only .line-number > :last-child { min-width: 30px; }
.read-only .change-marker { order: 1; font-size: 14px; color: inherit; }
.read-only .removed-row, .read-only .removed-row .line-number { background: #ffebe6; color: #942e24; }
.read-only .added-row, .read-only .added-row .line-number { background: #e3fcef; color: #116344; }
.read-only .changed-text { border-radius: 3px; background: #ffd2c8; }
.read-only .added-row .changed-text { background: #baf3db; }
.read-only .padding-row, .read-only .padding-row .line-number { background: #f6f7f9; }
.selected-lines { color: #0052cc; font-weight: 500; white-space: nowrap; }
.code-row[data-diff-row]:is(.removed-row, .added-row, .padding-row, .selected-row) { cursor: pointer; }
.read-only .selected-row, .read-only .selected-row .line-number { background: #dbeafe; color: #0052cc; }
.read-only .selected-row .line-number { box-shadow: inset 2px 0 #155eef; }
.read-only .selected-row .changed-text { background: transparent; }
.row-action { position: sticky; right: 0; display: flex; align-items: center; justify-content: end; flex: 0 0 auto; padding-right: 12px; margin-left: auto; background: inherit; }
.row-action button { display: inline-flex; align-items: center; justify-content: center; padding: 0 9px; gap: 5px; height: 26px; border-radius: 6px; color: #52637b; font: 500 12px/18px system-ui, sans-serif; cursor: pointer; }
.row-action svg { width: 16px; height: 16px; stroke-width: 2.2; }
.row-action button span { display: none; }
.row-action button:is(.expanded, :hover, :focus-visible) span { display: inline; }
.row-action button:is(.expanded, :hover, :focus-visible) {
  height: 28px; border: 1px solid #b3cdfb; color: #0052cc; background: white;
}
.row-action button:is(:hover, :focus-visible), .selected-row .row-action button.expanded { border-color: #155eef; }
.row-action button:disabled { opacity: .5; cursor: default; }
@media (max-width: 990px) {
  .read-only .dialog-header { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; }
  .read-only .header-actions { grid-row: 1; grid-column: 2; }
  .read-only .dialog-tabs { grid-column: 1 / -1; overflow-x: auto; }
}
@media (max-width: 700px) { .code-diff-overlay { padding: 8px; } .code-diff-dialog { height: 100%; } .dialog-header { padding: 16px; } .column-headings > div { padding: 0 10px; } }
</style>
