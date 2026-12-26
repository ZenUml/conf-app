import { diffLines } from 'diff'

export interface DiffRow {
  index: number
  original: string
  repaired: string
  originalPresent: boolean
  repairedPresent: boolean
  originalLineNumber: number | null
  repairedLineNumber: number | null
  hasChange: boolean
  blockIndex: number | null
}

export interface DiffBlock {
  index: number
  startRow: number
  endRow: number
  hasRemoval: boolean
  hasAddition: boolean
}

export interface AlignedDiff {
  rows: DiffRow[]
  blocks: DiffBlock[]
}

/** Align line chunks for display without rebuilding either source string. */
export function buildDiffRows(originalCode: string, repairedCode: string): AlignedDiff {
  return alignChanges(diffLines(originalCode, repairedCode))
}

export function alignChanges(chunks: ReturnType<typeof diffLines>): AlignedDiff {
  const rows: DiffRow[] = []

  const append = (originalLines: string[], repairedLines: string[], changed: boolean) => {
    const count = Math.max(originalLines.length, repairedLines.length)
    for (let index = 0; index < count; index += 1) {
      rows.push({
        index: rows.length,
        original: originalLines[index] ?? '',
        repaired: repairedLines[index] ?? '',
        originalPresent: index < originalLines.length,
        repairedPresent: index < repairedLines.length,
        originalLineNumber: null,
        repairedLineNumber: null,
        hasChange: changed,
        blockIndex: null,
      })
    }
  }

  for (let index = 0; index < chunks.length;) {
    const chunk = chunks[index]
    if (!chunk.added && !chunk.removed) {
      const lines = chunk.value.match(/[^\n]*\n|[^\n]+$/g) ?? []
      append(lines, lines, false)
      index += 1
      continue
    }

    const removed: string[] = []
    const added: string[] = []
    while (index < chunks.length && (chunks[index].removed || chunks[index].added)) {
      const current = chunks[index]
      const lines = current.value.match(/[^\n]*\n|[^\n]+$/g) ?? []
      if (current.removed) removed.push(...lines)
      if (current.added) added.push(...lines)
      index += 1
    }
    append(removed, added, true)
  }

  let originalLine = 0
  let repairedLine = 0
  for (const row of rows) {
    if (row.originalPresent) row.originalLineNumber = ++originalLine
    if (row.repairedPresent) row.repairedLineNumber = ++repairedLine
  }

  const blocks: DiffBlock[] = []
  for (const row of rows) {
    if (!row.hasChange) continue
    let block = blocks.at(-1)
    if (!block || block.endRow !== row.index - 1) {
      block = { index: blocks.length, startRow: row.index, endRow: row.index, hasRemoval: false, hasAddition: false }
      blocks.push(block)
    } else {
      block.endRow = row.index
    }
    row.blockIndex = block.index
    block.hasRemoval ||= row.originalPresent
    block.hasAddition ||= row.repairedPresent
  }

  return { rows, blocks }
}
