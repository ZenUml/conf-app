import { describe, expect, it } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import { errorText, repairPrompt } from './errorPrompt'

describe('error prompt builders', () => {
  it('formats an error summary without including source code', () => {
    const result = errorText(DiagramType.Sequence, 'Unexpected token')
    expect(result).toContain(`Diagram type: ${DiagramType.Sequence}`)
    expect(result).toContain('Unexpected token')
  })

  it('keeps the full source when it contains fenced code blocks', () => {
    const source = [
      'sequenceDiagram',
      'Note over A,B: first',
      '```mermaid',
      'flowchart LR',
      'A --> B',
      '```',
      '````txt',
      'literal fence content',
      '````',
    ].join('\n')
    const prompt = repairPrompt(DiagramType.Mermaid, 'Parse failed near line 4', source)

    expect(prompt).toContain(`Diagram type: ${DiagramType.Mermaid}`)
    expect(prompt).toContain('Parse failed near line 4')
    expect(prompt).toContain(source)
    expect(prompt).toContain('```mermaid\nflowchart LR')
    expect(prompt).toContain('````txt\nliteral fence content')
    expect(prompt).toMatch(/Full source:\n`````mermaid\n/)
    expect(prompt.endsWith('`````')).toBe(true)
  })
})
