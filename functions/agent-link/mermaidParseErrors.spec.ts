import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MERMAID_VERSION, mermaidSourceLine } from './mermaidParseErrors';
import { parseDsl } from './parseDsl';
import { guardUpdateDiagram } from './updateDiagramGuard';
import { HEADLESS_TOOLS } from './oauth/headlessTools';

const first = async (dsl: string) => {
  const r = await parseDsl('Mermaid', dsl);
  if (r.ok) throw new Error(`expected a parse error for:\n${dsl}`);
  return r.errors[0];
};

describe('MERMAID_VERSION', () => {
  // update_diagram's description and its parse refusals name this version.
  it('is the installed mermaid', () => {
    const pkg = createRequire(import.meta.url).resolve('mermaid/package.json');
    expect(JSON.parse(readFileSync(pkg, 'utf8')).version).toBe(MERMAID_VERSION);
  });

  it('is what update_diagram tells the agent', () => {
    const tool = HEADLESS_TOOLS.find((t) => t.name === 'update_diagram');
    expect(tool?.description).toContain(`Mermaid is checked with Mermaid ${MERMAID_VERSION},`);
  });
});

describe('Mermaid parse error lines point into the agent source', () => {
  // Mermaid numbers lines after removing front matter, directives, comment
  // lines and leading blank lines; every case below has its error on line N
  // of the source, where Mermaid itself says a smaller number.
  it.each([
    ['front matter', '---\ntitle: T\nconfig:\n  theme: dark\n---\nsequenceDiagram\n  A->>B: x\n  A->>B: a; b', 8],
    ['an init directive', '%%{init: {"theme":"dark"}}%%\nsequenceDiagram\n  A->>B: x\n  A->>B: a; b', 4],
    ['a leading comment', '%% hi\nsequenceDiagram\n  A->>B: x\n  A->>B: a; b', 4],
    ['a comment inside the body', 'sequenceDiagram\n  A->>B: x\n  %% note to self\n  A->>B: a; b', 4],
    ['leading blank lines', '\n\nsequenceDiagram\n  A->>B: x\n  A->>B: a; b', 5],
    ['CRLF line ends', '%% hi\r\nflowchart TD\r\n  A --> B\r\n  B --> end', 4],
    ['nothing to strip', 'sequenceDiagram\n  A->>B: x\n  A->>B: a; b', 3],
  ])('with %s', async (_, dsl, line) => {
    const e = await first(dsl);
    expect(e.line).toBe(line);
    expect(e.message).toMatch(new RegExp(`^Parse error on line ${line}:`));
  });

  it('falls back to the parser line when it is past the end', () => {
    expect(mermaidSourceLine('sequenceDiagram\n  A->>B: x', 9)).toBe(9);
  });
});

describe('Mermaid parse hints', () => {
  // Each source below fails in Mermaid itself, so the viewer would not draw
  // it either; the hint is the fix the parser's message does not say.
  it.each([
    ['semicolon_in_text', 'sequenceDiagram\n  A->>B: validate; then store\n  B-->>A: ok'],
    ['semicolon_in_text', 'sequenceDiagram\n  Note over A,B: a; b\n  A->>B: x'],
    ['reserved_end', 'sequenceDiagram\n  participant end\n  A->>end: x'],
    ['reserved_end', 'flowchart TD\n  A --> end'],
    ['unquoted_label', 'flowchart TD\n  A[call foo()] --> B'],
    ['unquoted_label', 'flowchart TD\n  A -->|f(x)| B'],
    ['angle_generic', 'classDiagram\n  class List<T>'],
  ])('%s', async (id, dsl) => {
    expect((await first(dsl)).hint?.id).toBe(id);
  });

  // The suggested fixes parse.
  it.each([
    'sequenceDiagram\n  A->>B: validate#59; then store',
    'sequenceDiagram\n  participant E as end\n  A->>E: x',
    'flowchart TD\n  A --> End',
    'flowchart TD\n  A["call foo()"] --> B\n  B -->|"f(x)"| C',
    'classDiagram\n  class List~T~\n  class M {\n    +Map~K, V~ m\n  }',
  ])('fix parses: %s', async (dsl) => {
    expect((await parseDsl('Mermaid', dsl)).ok).toBe(true);
  });

  it('gives none for an error it does not recognise', async () => {
    expect((await first('sequenceDiagram\n  A->>B\n')).hint).toBeUndefined();
  });
});

describe('update_diagram parse refusal', () => {
  it('names the line, quotes it, gives the fix and the Mermaid version', async () => {
    const dsl = '---\ntitle: Checkout\n---\nsequenceDiagram\n  A->>B: validate; then store';
    const r = await guardUpdateDiagram(dsl, { diagramType: 'Mermaid', dsl: 'sequenceDiagram\n  A->>B: x' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('parse_error');
    expect(r.hint).toBe('semicolon_in_text');
    expect(r.message).toMatch(/^Not saved: the source does not parse at line 5, column \d+: Parse error on line 5:/);
    expect(r.message).toContain('\nLine 5: A->>B: validate; then store\n');
    expect(r.message).toContain('\nFix: Mermaid sequence diagrams end a statement at `;`');
    expect(r.message).toContain(`checked with Mermaid ${MERMAID_VERSION}`);
  });
});

describe('Mermaid guide rule 11 (semicolon in sequence text)', () => {
  // The guide's own examples must behave as it says: the WRONG block fails with
  // the semicolon hint, the right block parses. A guide example that is itself
  // invalid Mermaid would teach the mistake it warns about.
  it('teaches examples that parse the way it says', async () => {
    const { MERMAID_DSL_GUIDE } = await import('./mermaidDslGuide');
    const rule = MERMAID_DSL_GUIDE.slice(MERMAID_DSL_GUIDE.indexOf('### 11.'), MERMAID_DSL_GUIDE.indexOf('## Notes'));
    const blocks = [...rule.matchAll(/```\n([\s\S]*?)```/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(2);
    const [wrong, right] = blocks;
    expect(wrong).toContain('%% WRONG');
    expect((await first(wrong)).hint?.id).toBe('semicolon_in_text');
    expect((await parseDsl('Mermaid', right)).ok).toBe(true);
  });
});
