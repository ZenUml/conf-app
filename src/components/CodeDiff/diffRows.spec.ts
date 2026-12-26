import { describe, expect, it } from 'vitest'
import { buildDiffRows } from './diffRows'

describe('buildDiffRows', () => {
  it('aligns changes and pads the shorter side', () => {
    const result = buildDiffRows('a\nb\nc\n', 'a\nx\ny\nc\n')
    expect(result.rows.map(({ original, repaired, hasChange }) => [original, repaired, hasChange])).toEqual([
      ['a\n', 'a\n', false],
      ['b\n', 'x\n', true],
      ['', 'y\n', true],
      ['c\n', 'c\n', false],
    ])
    expect(result.blocks).toEqual([{ index: 0, startRow: 1, endRow: 2, hasRemoval: true, hasAddition: true }])
  })

  it('counts separated change blocks', () => {
    const result = buildDiffRows('a\nb\nc\nd\ne\n', 'a\nB\nc\nD\ne\n')
    expect(result.blocks).toEqual([
      { index: 0, startRow: 1, endRow: 1, hasRemoval: true, hasAddition: true },
      { index: 1, startRow: 3, endRow: 3, hasRemoval: true, hasAddition: true },
    ])
  })

  it('preserves the final newline difference as display text and never returns rebuilt source', () => {
    const result = buildDiffRows('line', 'line\n')
    expect(result.rows.map(({ original, repaired, hasChange }) => [original, repaired, hasChange])).toEqual([
      ['line', 'line\n', true],
    ])
    expect(result).not.toHaveProperty('originalCode')
    expect(result).not.toHaveProperty('repairedCode')
  })

  it('returns one unchanged aligned row for identical input', () => {
    const result = buildDiffRows('one\ntwo\n', 'one\ntwo\n')
    expect(result.blocks).toEqual([])
    expect(result.rows.map((row) => row.hasChange)).toEqual([false, false])
  })

  it('distinguishes inserted, deleted, and real blank lines from padding', () => {
    const inserted = buildDiffRows('a\nc\n', 'a\n\nc\n').rows[1]
    expect(inserted).toMatchObject({ originalPresent: false, repairedPresent: true, originalLineNumber: null, repairedLineNumber: 2 })

    const deleted = buildDiffRows('a\n\nc\n', 'a\nc\n').rows[1]
    expect(deleted).toMatchObject({ originalPresent: true, repairedPresent: false, originalLineNumber: 2, repairedLineNumber: null })

    const actualBlank = buildDiffRows('a\n\nc\n', 'a\n\nc\n').rows[1]
    expect(actualBlank).toMatchObject({ original: '\n', repaired: '\n', originalPresent: true, repairedPresent: true, originalLineNumber: 2, repairedLineNumber: 2 })
  })
})
