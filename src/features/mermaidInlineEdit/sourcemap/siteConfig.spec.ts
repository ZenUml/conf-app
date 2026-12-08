import { describe, expect, it, vi } from 'vitest';

// The product's own site config, not a copy: this test is about what the app
// renders with. Mermaid 12 changed the default `layout` from dagre to elk, and
// the flowchart source map refuses ELK output, so a site config that leaves
// `layout` unset turned every flowchart read-only under Mermaid 12 (#1299).
vi.mock('@/utils/mermaid/loadMermaid', async () => {
  const { MERMAID_CONFIG } = await import('@/utils/mermaid/mermaidConfig');
  const m = (await import('mermaid')).default;
  m.initialize({ ...MERMAID_CONFIG });
  return { loadMermaid: async () => m };
});

import mermaid from 'mermaid';
import { getFlowchartSourceMap } from './getFlowchartSourceMap';

describe('the product Mermaid site config', () => {
  it('lays flowcharts out with dagre whatever the installed Mermaid defaults to', async () => {
    await mermaid.parse('flowchart LR\nA --> B');
    expect((mermaid as any).mermaidAPI.getConfig().layout).toBe('dagre');
  });

  it('gives a flowchart a source map, so inline edit and source caret work', async () => {
    const reasons: string[] = [];
    const map = await getFlowchartSourceMap('flowchart LR\n  A[Start] -->|yes| B(Round label)', {
      onReject: (r) => reasons.push(r),
    });
    expect(reasons).toEqual([]);
    expect(map).not.toBeNull();
  });

  it('still honours a diagram that asks for ELK itself: no map, as before', async () => {
    const reasons: string[] = [];
    const code = '---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A[Start] --> B';
    expect(await getFlowchartSourceMap(code, { onReject: (r) => reasons.push(r) })).toBeNull();
    expect(reasons).toEqual(['ELK layout']);
  });
});
