import { it } from 'vitest';
import { guardUpdateDiagram } from './updateDiagramGuard';

const style = Array.from({ length: 3 }, (_, i) => `  style N${i} fill:#e3f2fd,stroke:#1565c0,stroke-width:2px`);
const small = ['flowchart TD', '  %% checkout', '  A[Cart] --> B{Paid?}', '  B -->|yes| C[Ship]', '  B -->|no| D[Remind]', ...style].join('\n');
const smallSimplified = small.split('\n').filter((l) => !/^\s*(style|%%)/.test(l)).join('\n');
const big = ['flowchart TD', ...Array.from({ length: 120 }, (_, i) => `  N${i}[Step number ${i}] --> N${i + 1}`)].join('\n');
const bigTruncated = big.split('\n').slice(0, 48).join('\n');

it('probe', async () => {
  const cases: [string, string, string, Record<string, unknown>?][] = [
    ['small diagram, styling and comment removed', small, smallSimplified],
    ['large diagram cut to 40%', big, bigTruncated],
    ['large diagram cut to 40%, confirmLargeRemoval: true', big, bigTruncated, { confirmLargeRemoval: true }],
  ];
  for (const [name, current, next, opts] of cases) {
    const r = await (guardUpdateDiagram as any)(next, { diagramType: 'Mermaid', dsl: current }, opts);
    console.log(JSON.stringify({ case: name, current_chars: current.length, new_chars: next.length, ok: r.ok, reason: r.reason, kept_pct: r.kept_pct ?? r.size?.kept_pct, overridden: r.size?.overridden, message: r.message }));
  }
});
