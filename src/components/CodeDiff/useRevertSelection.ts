import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { AlignedDiff, DiffRow } from './diffRows'

interface RevertAction {
  indexes: number[]
  label: string
  description: string
  selected: boolean
}

function lineRange(rows: DiffRow[], indexes: number[]) {
  const first = rows[indexes[0]]
  const last = rows[indexes.at(-1)!]
  const left = !first.repairedPresent
  const number = left ? 'originalLineNumber' : 'repairedLineNumber'
  const prefix = left ? 'Saved line' : 'Line'
  if (indexes.length === 1) return prefix + ' ' + first[number]
  // An uneven replacement may span both coordinate systems. A drag can
  // also cross unchanged rows. Don't imply that every line will be reverted.
  if (last[number] === null || last.index - first.index + 1 !== indexes.length) {
    return indexes.length + ' changed lines'
  }
  return prefix + 's ' + first[number] + '–' + last[number]
}

export function useRevertSelection(
  diff: Ref<AlignedDiff>,
  pane: Ref<HTMLElement | null>,
  canRevert: () => boolean,
) {
  const range = ref<{ anchor: number; end: number }>()
  const selected = computed(() => {
    const indexes = new Set<number>()
    if (range.value) {
      const { anchor, end } = range.value
      for (let i = Math.min(anchor, end); i <= Math.max(anchor, end); i++) {
        if (diff.value.rows[i]?.hasChange) indexes.add(i)
      }
    }
    return indexes
  })
  const selectionLabel = computed(() => selected.value.size
    ? lineRange(diff.value.rows, [...selected.value]) + ' selected' : '')

  const actions = computed(() => {
    const result: Record<number, RevertAction> = {}
    if (!canRevert()) return result
    const { blocks, rows } = diff.value
    function add(indexes: number[], isSelected: boolean) {
      const count = indexes.length
      const label = 'Revert ' + count + (count === 1 ? ' line' : ' lines')
      const description = label + ' · ' + lineRange(rows, indexes)
      result[indexes[0]] = { indexes, label, description, selected: isSelected }
    }
    for (const { startRow, endRow } of blocks) {
      const indexes = []
      for (let i = startRow; i <= endRow; i++) {
        if (selected.value.has(i)) break
        indexes.push(i)
      }
      if (indexes.length === endRow - startRow + 1) add(indexes, false)
    }
    if (selected.value.size) add([...selected.value], true)
    return result
  })

  let pointer: number | undefined
  function stopDrag() {
    pointer = undefined
    window.removeEventListener('pointerup', stopDrag)
    window.removeEventListener('pointercancel', clearRange)
    window.removeEventListener('blur', stopDrag)
  }
  function clearRange() {
    stopDrag()
    range.value = undefined
  }
  function startRange(event: PointerEvent) {
    if (!canRevert() || event.button !== 0 || !(event.target instanceof Element)) return
    if (event.target.closest('.row-action button')) return
    const row = event.target.closest<HTMLElement>('[data-diff-row]')
    const index = Number(row?.dataset.diffRow)
    if (!diff.value.rows[index]?.hasChange) return clearRange()
    event.preventDefault()
    // The selected rows are the pointer feedback. Keep Esc inside the modal
    // without giving either code pane a keyboard focus outline.
    row?.closest<HTMLElement>('[role=dialog]')?.focus({ preventScroll: true })
    range.value = { anchor: event.shiftKey && range.value ? range.value.anchor : index, end: index }
    pointer = event.pointerId ?? 0
    window.addEventListener('pointerup', stopDrag)
    window.addEventListener('pointercancel', clearRange)
    window.addEventListener('blur', stopDrag)
  }
  function extendRange(event: PointerEvent) {
    if (pointer === undefined || pointer !== (event.pointerId ?? 0) || !range.value || !(event.target instanceof Element)) return
    const row = event.target.closest<HTMLElement>('[data-diff-row]')
    if (row) range.value.end = Number(row.dataset.diffRow)
  }
  function moveRange(event: KeyboardEvent, index: number) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const active = actions.value[index]?.selected ? range.value : undefined
    const step = event.key === 'ArrowDown' ? 1 : -1
    let end = (active?.end ?? index) + step
    const { rows } = diff.value
    while (rows[end] && !rows[end].hasChange) end += step
    if (!rows[end]) end = active?.end ?? index
    range.value = { anchor: event.shiftKey ? active?.anchor ?? index : end, end }
    nextTick(() => {
      const first = selected.value.values().next().value
      pane.value?.querySelector<HTMLButtonElement>(`[data-diff-row="${first}"] button`)?.focus({ preventScroll: true })
      pane.value?.querySelector(`[data-diff-row="${end}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
  }
  watch([diff, canRevert], clearRange)
  onBeforeUnmount(stopDrag)
  return { selected, selectionLabel, actions, clearRange, startRange, extendRange, moveRange }
}
