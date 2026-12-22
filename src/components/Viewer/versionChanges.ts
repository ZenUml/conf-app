import { diffLines } from 'diff'

export type SourceLine = {
  text: string
  number: number
  kind?: 'added' | 'removed'
  edit?: number
}

function splitLines(code: string) {
  return code ? code.replace(/\r?\n$/, '').split(/\r\n?|\n/) : []
}

export function sourceLines(code: string): SourceLine[] {
  return splitLines(code).map((text, index) => ({ text, number: index + 1 }))
}

// A single ordered list drives the code pane, the summary and keyboard navigation.
// Removed lines refer to the earlier revision, all other numbers to the newer one.
export function versionChanges(before: string, after: string) {
  const chunks = diffLines(before, after, { timeout: 100, stripTrailingCr: true })
  if (!chunks) return null
  const lines: SourceLine[] = []
  const edits: SourceLine[] = []
  let oldNumber = 0
  let newNumber = 0
  let added = 0
  for (const chunk of chunks) {
    for (const text of splitLines(chunk.value)) {
      if (!chunk.added) oldNumber++
      if (!chunk.removed) newNumber++
      const line: SourceLine = { text, number: chunk.removed ? oldNumber : newNumber }
      if (chunk.added || chunk.removed) {
        line.kind = chunk.added ? 'added' : 'removed'
        if (chunk.added) added++
        line.edit = edits.length
        edits.push(line)
      }
      lines.push(line)
    }
  }
  return { lines, edits, added, removed: edits.length - added }
}
