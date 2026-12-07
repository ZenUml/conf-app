import { describe, it, expect } from 'vitest';
import {
  parseDsl,
  normalizeDialect,
  computeStats,
  zenumlStats,
  mermaidStats,
  summarizeParserMessage,
  MAX_ERROR_MESSAGE_CHARS,
} from './parseDsl';

describe('normalizeDialect', () => {
  it('maps DiagramType enum values (macro-reported) to parser families', () => {
    expect(normalizeDialect('Sequence')).toBe('zenuml');
    expect(normalizeDialect('Mermaid')).toBe('mermaid');
    expect(normalizeDialect('PlantUml')).toBe('plantuml');
  });
  it('accepts lowercase dialect names too', () => {
    expect(normalizeDialect('zenuml')).toBe('zenuml');
    expect(normalizeDialect('mermaid')).toBe('mermaid');
    expect(normalizeDialect('plantuml')).toBe('plantuml');
  });
  it('maps OpenApi (budget-permitting tier) to its own structural-lint dialect', () => {
    expect(normalizeDialect('OpenApi')).toBe('openapi');
    expect(normalizeDialect('openapi')).toBe('openapi');
  });
  it('maps anything we still don\'t parse to "unknown"', () => {
    expect(normalizeDialect('Graph')).toBe('unknown');
    expect(normalizeDialect('Embed')).toBe('unknown');
    expect(normalizeDialect(undefined)).toBe('unknown');
    expect(normalizeDialect('')).toBe('unknown');
  });
});

describe('parseDsl — ZenUML (Sequence)', () => {
  it('accepts valid DSL and returns structural stats', async () => {
    const r = await parseDsl('Sequence', 'A->B: hi\nB->C: yo');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.stats).toEqual({ participants: 3, messages: 2 });
      expect(r.unvalidated).toBeUndefined();
    }
  });

  it('rejects a hard syntax error with a structured line/col error', async () => {
    const r = await parseDsl('Sequence', 'if x { A->B: y'); // missing '(' around condition
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.length).toBeGreaterThanOrEqual(1);
      expect(r.errors[0].line).toBe(1);
      expect(typeof r.errors[0].col).toBe('number');
      expect(typeof r.errors[0].message).toBe('string');
      expect(r.errors[0].message.length).toBeGreaterThan(0);
    }
  });

  it('rejects an unterminated method call with a line/col error', async () => {
    const r = await parseDsl('Sequence', 'A.method(');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].line).toBe(1);
  });
});

describe('parseDsl — Mermaid', () => {
  it('accepts a valid flowchart and returns stats', async () => {
    const r = await parseDsl('Mermaid', 'flowchart TD\n  A-->B\n  B-->C');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.stats).toBeDefined();
      expect(r.stats!.messages).toBe(2);
      expect(r.stats!.participants).toBeGreaterThanOrEqual(3);
    }
  });

  it('accepts a valid sequenceDiagram', async () => {
    const r = await parseDsl('Mermaid', 'sequenceDiagram\n  Alice->>Bob: hi\n  Bob-->>Alice: ok');
    expect(r.ok).toBe(true);
  });

  it('rejects an invalid sequenceDiagram with a line number', async () => {
    const r = await parseDsl('Mermaid', 'sequenceDiagram\n  Alice-->Bob hi');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0].line).toBe(2);
      expect(typeof r.errors[0].message).toBe('string');
    }
  });

  // Agents used to get only "Parse error on line 3:" — the first line of
  // jison's four-line message — with nothing to act on.
  it('keeps the "Expecting …" line of a multi-line jison error', async () => {
    const r = await parseDsl('Mermaid', 'flowchart TD\n A --> ');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const { message } = r.errors[0];
      expect(message).toMatch(/^Parse error on line \d+:/);
      expect(message).toContain('Expecting');
      expect(message).toContain("got 'EOF'");
      expect(message).not.toContain('\n');
      expect(message).not.toMatch(/-\^/);
      expect(message.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE_CHARS);
    }
  });

  // The viewer registers @mermaid-js/mermaid-zenuml (src/utils/mermaid/loadMermaid.ts),
  // so a Mermaid macro whose text starts with `zenuml` renders as ZenUML. Bare
  // Mermaid core has no such type and threw "No diagram type detected", which
  // made every update_diagram on such a macro a guardrail refusal.
  describe('zenuml block (mermaid-zenuml plugin)', () => {
    it('accepts a valid zenuml block and counts it as ZenUML', async () => {
      const r = await parseDsl('Mermaid', 'zenuml\n  title Demo\n  Alice->Bob: hello\n  Bob->Alice: ok');
      expect(r).toEqual({ ok: true, stats: { participants: 2, messages: 2 } });
    });

    it('accepts a zenuml block after front matter and a comment', async () => {
      const dsl = '---\ntitle: Demo\n---\n%% a note\nzenuml\n  Alice->Bob: hello';
      const r = await parseDsl('Mermaid', dsl);
      expect(r.ok).toBe(true);
    });

    it('rejects an invalid zenuml block on the line of the Mermaid text', async () => {
      const r = await parseDsl('Mermaid', 'zenuml\n  Alice->Bob: hello\n  if(x {');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors[0].line).toBe(3);
    });

    it('computeStats counts a zenuml block as ZenUML, matching parseDsl', () => {
      expect(computeStats('Mermaid', 'zenuml\n  Alice->Bob: hello\n  Bob->Alice: ok')).toEqual({
        participants: 2,
        messages: 2,
      });
    });
  });
});

describe('summarizeParserMessage', () => {
  it('drops the source excerpt and caret, keeps header and expectation', () => {
    const raw = "Parse error on line 2:\n...ram  Alice-->Bob hi\n----------------------^\nExpecting 'TXT', got 'NEWLINE'";
    expect(summarizeParserMessage(raw)).toBe("Parse error on line 2: Expecting 'TXT', got 'NEWLINE'");
  });

  it('keeps a langium message whole, flattening the newline it quotes', () => {
    const raw = "Parsing failed:  Parse error on line 2, column 13: Expecting token of type 'STRING' but found `\n`.";
    expect(summarizeParserMessage(raw)).toBe(
      "Parsing failed:  Parse error on line 2, column 13: Expecting token of type 'STRING' but found ` `.",
    );
  });

  it('caps the length', () => {
    const raw = `Parse error on line 1:\nx\n^\nExpecting ${"'TOKEN', ".repeat(100)}got 'EOF'`;
    const out = summarizeParserMessage(raw);
    expect(out.length).toBe(MAX_ERROR_MESSAGE_CHARS);
    // The token the parser hit survives the cut: it is what says what went wrong.
    expect(out.endsWith("…, got 'EOF'")).toBe(true);
  });
});

describe('parseDsl — PlantUML (structural lint, no stats)', () => {
  it('accepts a balanced @startuml/@enduml envelope', async () => {
    const r = await parseDsl('PlantUml', '@startuml\nA -> B: hi\n@enduml');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.stats).toBeUndefined(); // charter: plantuml stats skipped
  });

  it('rejects a missing envelope', async () => {
    const r = await parseDsl('PlantUml', 'A -> B: hi');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => /@start|@end/.test(e.message))).toBe(true);
  });

  it('rejects an unbalanced brace with a line/col', async () => {
    const r = await parseDsl('PlantUml', '@startuml\nclass Foo {\n@enduml');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => /Unclosed|Unbalanced/.test(e.message))).toBe(true);
  });
});

describe('parseDsl — OpenAPI (structural YAML/JSON lint, no stats, no schema validation)', () => {
  it('accepts a valid OpenAPI 3.x YAML document', async () => {
    const r = await parseDsl(
      'OpenApi',
      ['openapi: 3.0.0', 'info:', '  title: Widget API', '  version: "1.0"', 'paths: {}'].join('\n'),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.stats).toBeUndefined(); // charter: openapi stats skipped — it's a document, not a message sequence
      expect(r.unvalidated).toBeUndefined(); // it IS validated now, not passed through
    }
  });

  it('accepts a valid Swagger 2.0 document', async () => {
    const r = await parseDsl(
      'OpenApi',
      ['swagger: "2.0"', 'info:', '  title: Widget API', '  version: "1.0"', 'paths: {}'].join('\n'),
    );
    expect(r.ok).toBe(true);
  });

  it('accepts a valid OpenAPI document authored as JSON', async () => {
    const json = JSON.stringify({ openapi: '3.0.0', info: { title: 'Widget API', version: '1.0' }, paths: {} });
    const r = await parseDsl('OpenApi', json);
    expect(r.ok).toBe(true);
  });

  it('rejects bad mapping indentation with a line/col error (corpus signature #1, 52.9%)', async () => {
    const badIndent = [
      'openapi: 3.0.0',
      'info:',
      '  title: Widget API',
      '  version: "1.0"',
      'paths:',
      '  /widgets:',
      '   get:',
      '     summary: list widgets',
      '    operationId: listWidgets', // misaligned — one space short of its sibling
    ].join('\n');
    const r = await parseDsl('OpenApi', badIndent);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0].line).toBeGreaterThan(0);
      expect(typeof r.errors[0].col).toBe('number');
      expect(r.errors[0].message).toMatch(/indent/i);
    }
  });

  it('rejects a duplicate mapping key with a line/col error (corpus signature #2, 47.1%)', async () => {
    const dupKey = [
      'openapi: 3.0.0',
      'info:',
      '  title: Widget API',
      '  version: "1.0"',
      'paths:',
      '  /widgets:',
      '    get:',
      '      responses:',
      "        '500':",
      '          description: server error',
      "        '500':",
      '          description: duplicate entry',
    ].join('\n');
    const r = await parseDsl('OpenApi', dupKey);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0].line).toBeGreaterThan(0);
      expect(r.errors[0].message).toMatch(/duplicat/i);
    }
  });

  it('rejects a document missing both openapi and swagger keys', async () => {
    const r = await parseDsl('OpenApi', ['info:', '  title: x', 'paths: {}'].join('\n'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].message).toMatch(/openapi.*swagger|swagger.*openapi/i);
  });

  it('rejects a non-mapping top level (e.g. a bare array)', async () => {
    const r = await parseDsl('OpenApi', '- just\n- a\n- list');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].message).toMatch(/mapping/i);
  });
});

describe('parseDsl — AsyncAPI (structural, like OpenAPI)', () => {
  it('maps the AsyncAPI spellings to its dialect', () => {
    expect(normalizeDialect('AsyncAPI')).toBe('asyncapi');
    expect(normalizeDialect('async-api')).toBe('asyncapi');
  });

  it('accepts YAML or JSON with a top-level asyncapi key', async () => {
    expect((await parseDsl('AsyncAPI', 'asyncapi: 3.0.0\ninfo:\n  title: x\n  version: "1"\n')).ok).toBe(true);
    expect((await parseDsl('AsyncAPI', '{"asyncapi":"2.6.0","info":{"title":"x","version":"1"}}')).ok).toBe(true);
  });

  it('rejects a document without the asyncapi key, and bad YAML with its line', async () => {
    const missing = await parseDsl('AsyncAPI', 'openapi: 3.0.0\n');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors[0].message).toMatch(/'asyncapi'/);
    const broken = await parseDsl('AsyncAPI', 'asyncapi: 3.0.0\ninfo:\n  title: x\n bad: indent\n');
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.errors[0].line).toBeGreaterThan(1);
  });
});

describe('parseDsl — unknown/unparseable dialects pass through', () => {
  it('never blocks a dialect we cannot parse (returns ok + unvalidated)', async () => {
    for (const t of ['Graph', 'Markdown', 'Embed', 'somethingNew']) {
      const r = await parseDsl(t, 'literally anything <xml/>');
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.unvalidated).toBe(true);
        expect(r.stats).toBeUndefined();
      }
    }
  });
});

describe('computeStats / structural counters', () => {
  it('zenumlStats ignores comments and control-flow lines', () => {
    const dsl = `// header comment
A.method() {
  B->C: hello
  if (cond) {
    C->D: world
  }
}`;
    const s = zenumlStats(dsl);
    // messages: A.method(), B->C, C->D  = 3; participants: A,B,C,D = 4
    expect(s.messages).toBe(3);
    expect(s.participants).toBe(4);
  });

  it('mermaidStats counts arrows as messages and endpoints as participants', () => {
    const s = mermaidStats('flowchart LR\n  A-->B\n  B-->C\n  C-->A');
    expect(s.messages).toBe(3);
    expect(s.participants).toBe(3);
  });

  it('computeStats returns undefined for skipped/unknown dialects', () => {
    expect(computeStats('PlantUml', '@startuml\nA->B\n@enduml')).toBeUndefined();
    expect(computeStats('OpenApi', 'openapi: 3.0.0\ninfo:\n  title: x\npaths: {}')).toBeUndefined();
    expect(computeStats('Graph', 'x')).toBeUndefined();
  });
});
