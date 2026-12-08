import { describe, it, expect } from 'vitest';
import {
  checkDataLoss,
  dataLossMessage,
  guardUpdateDiagram,
  DATA_LOSS_MIN_RATIO,
  DATA_LOSS_MIN_REMOVED_NONWS,
} from './updateDiagramGuard';

// A deliberately substantial current diagram: a truncation of it removes more
// than DATA_LOSS_MIN_REMOVED_NONWS, so the data-loss guard is armed.
const BIG_CURRENT_DSL = [
  'Alice->Bob: request authentication token',
  'Bob->AuthService: validate the supplied credentials',
  'AuthService->Bob: token issued successfully',
  'Bob->Alice: here is your fresh session token',
  'Alice->Bob: fetch the current user profile',
  'Bob->Alice: profile payload has been returned',
  'Alice->Bob: update the notification preferences',
  'Bob->PrefService: store the new preferences',
  'PrefService->Bob: preferences saved',
  'Bob->Alice: your preferences were updated',
].join('\n');

function nonWs(s: string): number {
  return s.replace(/\s+/g, '').length;
}

/**
 * Build a valid, parseable ZenUML diagram whose non-whitespace length is
 * EXACTLY `targetNonWs` — whole `Alice->Bob: ...` statement lines, topped up
 * with a harmless trailing `// xxxx` comment for the remainder. Lets the
 * ratio-boundary tests below assert exact percentages of the 0.80 threshold
 * instead of approximate ones.
 */
function buildZenumlOfLength(targetNonWs: number): string {
  const lines: string[] = [];
  let total = 0;
  let i = 0;
  for (;;) {
    i++;
    const line = `Alice->Bob: request number ${i} for authentication details`;
    const lineNonWs = nonWs(line);
    if (total + lineNonWs > targetNonWs) break;
    lines.push(line);
    total += lineNonWs;
  }
  const remaining = targetNonWs - total;
  if (remaining > 0) {
    // "//" contributes 2 non-ws chars; pad the rest with 'x'.
    lines.push(`// ${'x'.repeat(Math.max(0, remaining - 2))}`);
  }
  return lines.join('\n');
}

describe('guardUpdateDiagram — parse gate (C0)', () => {
  it('rejects DSL that does not parse, with structured line/col errors and no forward', async () => {
    const r = await guardUpdateDiagram('A.method(', { diagramType: 'Sequence', dsl: 'A->B: hi' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('parse_error');
      expect(r.errors?.[0].line).toBe(1);
      expect(r.message).toMatch(/^Not saved: the source does not parse at line 1, column \d+: /);
      expect(r.message).toContain('\nLine 1: A.method(');
      expect(r.message).not.toContain('Mermaid');
    }
  });

  it('accepts valid DSL', async () => {
    const r = await guardUpdateDiagram('A->B: hi', { diagramType: 'Sequence', dsl: 'A->B: hi' });
    expect(r.ok).toBe(true);
  });

  // A Mermaid macro whose text starts with `zenuml` renders through the
  // mermaid-zenuml plugin; bare Mermaid core used to refuse it as a parse error.
  describe('Mermaid macro holding a zenuml block', () => {
    const current = 'zenuml\n  title Demo\n  Alice->Bob: hello\n  Bob->Alice: ok';

    it('accepts an edited zenuml block and reports a ZenUML-counted diff', async () => {
      const next = 'zenuml\n  title Demo\n  Alice->Bob: hello\n  Bob->Carol: forward\n  Bob->Alice: ok';
      const r = await guardUpdateDiagram(next, { diagramType: 'Mermaid', dsl: current });
      expect(r).toMatchObject({
        ok: true,
        diff: { participants_before: 2, participants_after: 3, messages_before: 2, messages_after: 3 },
      });
    });

    it('still rejects a broken zenuml block with the error on the agent-text line', async () => {
      const r = await guardUpdateDiagram('zenuml\n  Alice->Bob: hello\n  if(x {', {
        diagramType: 'Mermaid',
        dsl: current,
      });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe('parse_error');
        expect(r.errors?.[0].line).toBe(3);
      }
    });
  });
});

describe('guardUpdateDiagram — data-loss hard reject (C2)', () => {
  it('rejects a catastrophic truncation against a non-trivial current diagram', async () => {
    const tiny = 'A->B: hi';
    const r = await guardUpdateDiagram(tiny, { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('data_loss');
      expect(r.input_len).toBe(BIG_CURRENT_DSL.length);
      expect(r.output_len).toBe(tiny.length);
      expect(r.kept_pct).toBe(Math.round((nonWs(tiny) / nonWs(BIG_CURRENT_DSL)) * 100));
    }
  });

  it('passes a mild shrink (one line of ten) and reports the sizes', async () => {
    const mild = BIG_CURRENT_DSL.split('\n').slice(0, 9).join('\n');
    const r = await guardUpdateDiagram(mild, { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.size).toEqual({
        input_len: BIG_CURRENT_DSL.length,
        output_len: mild.length,
        kept_pct: Math.round((nonWs(mild) / nonWs(BIG_CURRENT_DSL)) * 100),
      });
    }
  });

  // The 2026-11 false refusals: small diagrams (384-991 characters) simplified
  // to 73-80% of their length, removing 68-216 characters.
  it('passes a big proportional cut of a small diagram (under the removal floor)', async () => {
    const current = buildZenumlOfLength(400);
    const simplified = buildZenumlOfLength(150); // 37% kept, 250 removed
    const r = await guardUpdateDiagram(simplified, { diagramType: 'Sequence', dsl: current });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.size?.overridden).toBeUndefined();
  });

  it('passes a small diagram cut to nothing much (the old current-size floor)', async () => {
    const currentSmall = 'A->B: hi\nB->C: yo';
    const r = await guardUpdateDiagram('A->B: x', { diagramType: 'Sequence', dsl: currentSmall });
    expect(r.ok).toBe(true);
  });

  it('threshold constants are the documented values', () => {
    expect(DATA_LOSS_MIN_RATIO).toBe(0.8);
    expect(DATA_LOSS_MIN_REMOVED_NONWS).toBe(300);
  });

  describe('0.80 ratio boundary (Track E1 corpus sweep, 2026-07-10)', () => {
    const CURRENT_2000 = buildZenumlOfLength(2000);

    it('rejects a shrink to exactly ratio 0.79 (just under the 0.80 floor)', async () => {
      const shrunk79 = buildZenumlOfLength(1580); // 1580/2000 = 0.79, 420 removed
      const r = await guardUpdateDiagram(shrunk79, { diagramType: 'Sequence', dsl: CURRENT_2000 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe('data_loss');
    });

    it('passes a shrink to exactly ratio 0.81 (just over the 0.80 floor)', async () => {
      const shrunk81 = buildZenumlOfLength(1620); // 1620/2000 = 0.81
      const r = await guardUpdateDiagram(shrunk81, { diagramType: 'Sequence', dsl: CURRENT_2000 });
      expect(r.ok).toBe(true);
    });
  });

  describe('removal floor boundary (DATA_LOSS_MIN_REMOVED_NONWS)', () => {
    const CURRENT_1000 = buildZenumlOfLength(1000);

    it('rejects a 0.70 shrink that removes exactly 300', async () => {
      const r = await guardUpdateDiagram(buildZenumlOfLength(700), { diagramType: 'Sequence', dsl: CURRENT_1000 });
      expect(r.ok).toBe(false);
    });

    it('passes a 0.71 shrink that removes 290', async () => {
      const r = await guardUpdateDiagram(buildZenumlOfLength(710), { diagramType: 'Sequence', dsl: CURRENT_1000 });
      expect(r.ok).toBe(true);
    });
  });

  describe('confirmLargeRemoval', () => {
    it('saves a suspected truncation the agent confirms, and marks it overridden', async () => {
      const tiny = 'A->B: hi';
      const r = await guardUpdateDiagram(
        tiny,
        { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL },
        { confirmLargeRemoval: true },
      );
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.size).toMatchObject({ input_len: BIG_CURRENT_DSL.length, output_len: tiny.length, overridden: true });
      }
    });

    it('does not mark an ordinary edit overridden just because the flag was sent', async () => {
      const mild = BIG_CURRENT_DSL.split('\n').slice(0, 9).join('\n');
      const r = await guardUpdateDiagram(
        mild,
        { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL },
        { confirmLargeRemoval: true },
      );
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.size?.overridden).toBeUndefined();
    });

    it('still runs the parse gate on a confirmed removal', async () => {
      const r = await guardUpdateDiagram(
        'A.method(',
        { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL },
        { confirmLargeRemoval: true },
      );
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe('parse_error');
    });
  });

  describe('the refusal message', () => {
    it('names the threshold, rules out resending and creating a new diagram, and gives the way through', async () => {
      const r = await guardUpdateDiagram('A->B: hi', { diagramType: 'Sequence', dsl: BIG_CURRENT_DSL });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      const kept = Math.floor((nonWs('A->B: hi') / nonWs(BIG_CURRENT_DSL)) * 100);
      expect(r.message).toBe(
        `Not saved. The new source keeps ${kept}% of the current diagram ` +
          `(${nonWs(BIG_CURRENT_DSL)} -> ${nonWs('A->B: hi')} non-whitespace characters), and update_diagram refuses ` +
          'anything under 80% because that is usually an accidental truncation. ' +
          'Do not resend the same source, and do not create a new diagram instead: that leaves the old one in place. ' +
          'If content was dropped by mistake, call read_diagram, apply your change to the full source and send all of it. ' +
          'If the user asked to remove this much (for example styling, comments or whole sections), ' +
          'send the same source again with confirmLargeRemoval: true.',
      );
    });

    it('floors the percentage, so a refusal never says it kept 80%', () => {
      const verdict = checkDataLoss('x'.repeat(2000), 'x'.repeat(1599));
      expect(verdict.suspected).toBe(true);
      expect(verdict.keptPct).toBe(80);
      expect(dataLossMessage('diagram', verdict)).toContain('keeps 79% of the current diagram');
    });

    it('says the same for a page, in page terms', () => {
      const message = dataLossMessage('page', checkDataLoss('x'.repeat(2000), 'x'.repeat(100)));
      expect(message).toContain('The new body keeps 5% of the current page');
      expect(message).toContain('update_page refuses anything under 80%');
      expect(message).toContain('do not create a new page instead');
      expect(message).toContain('call read_page');
      expect(message).toContain('send the same body again with confirmLargeRemoval: true');
    });
  });
});

describe('guardUpdateDiagram — data-loss now covers non-DSL diagram types', () => {
  // Track E1 sweep, evidence/E1-dataloss-sweep.md Finding 1: 2 real OpenApi
  // truncations in the corpus were architecturally unreachable because the
  // guard used to pass non-DSL diagramTypes through BEFORE the length check.
  // The check runs first now, so it fires here regardless of dialect.
  const BIG_OPENAPI_DSL = [
    'openapi: 3.0.0',
    'info:',
    '  title: Example API',
    '  version: 1.0.0',
    'paths:',
    '  /widgets:',
    '    get:',
    '      summary: list all widgets in the catalog',
    '      responses:',
    '        "200":',
    '          description: a paginated list of widgets',
    '  /widgets/{widgetId}:',
    '    get:',
    '      summary: fetch one widget by its identifier',
    '      responses:',
    '        "200":',
    '          description: the widget with all of its attributes',
    '        "404":',
    '          description: no widget exists with that identifier',
  ].join('\n');

  it('rejects a catastrophic truncation on a non-DSL type (OpenApi)', async () => {
    const truncated = '{"openapi": "3.0.0"'; // cut off mid-token, like the corpus rows
    const r = await guardUpdateDiagram(truncated, { diagramType: 'OpenApi', dsl: BIG_OPENAPI_DSL });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('data_loss');
      expect(r.input_len).toBe(BIG_OPENAPI_DSL.length);
      expect(r.output_len).toBe(truncated.length);
    }
  });

  // OpenAPI gained its own lightweight structural parse gate (budget-permitting
  // tier, see evidence/B-signature-mining.md §4) — a well-formed revision is no
  // longer merely passed-through unvalidated, it's genuinely checked.
  it('a well-formed OpenAPI revision passes the (now real) structural parse gate', async () => {
    const revised = BIG_OPENAPI_DSL.replace('Example API', 'Example API v2');
    const r = await guardUpdateDiagram(revised, { diagramType: 'OpenApi', dsl: BIG_OPENAPI_DSL });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unvalidated).toBeUndefined();
  });

  it('rejects a malformed OpenAPI revision (duplicate key) with a structured parse error', async () => {
    const dup = [
      'openapi: 3.0.0',
      'info:',
      '  title: Example API',
      '  version: 1.0.0',
      'paths:',
      '  /widgets:',
      '    get:',
      '      responses:',
      "        '500':",
      '          description: server error',
      "        '500':",
      '          description: duplicate error entry',
    ].join('\n');
    const r = await guardUpdateDiagram(dup, { diagramType: 'OpenApi', dsl: BIG_OPENAPI_DSL });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('parse_error');
      expect(r.errors?.[0].message).toMatch(/duplicat/i);
    }
  });
});

describe('guardUpdateDiagram — semantic diff (C3, info only)', () => {
  it('attaches before/after participant + message counts on success', async () => {
    const r = await guardUpdateDiagram('A->B: x\nB->C: y', { diagramType: 'Sequence', dsl: 'A->B: x' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.diff).toEqual({
        participants_before: 2,
        participants_after: 3,
        messages_before: 1,
        messages_after: 2,
      });
    }
  });

  it('omits the diff when there is no baseline snapshot dsl', async () => {
    const r = await guardUpdateDiagram('A->B: x', { diagramType: 'Sequence' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.diff).toBeUndefined();
  });
});

describe('guardUpdateDiagram — never blocks what it cannot parse', () => {
  it('passes through unvalidated when no snapshot at all (no dialect known)', async () => {
    const r = await guardUpdateDiagram('anything at all', undefined);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unvalidated).toBe(true);
  });

  it('passes through unvalidated for an unparseable dialect (e.g. Graph)', async () => {
    const r = await guardUpdateDiagram('<mxGraphModel>...</mxGraphModel>', { diagramType: 'Graph', dsl: 'x' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unvalidated).toBe(true);
  });
});
