import mermaid from 'mermaid';
import { describe, expect, it } from 'vitest';

import { MERMAID_CONFIG } from './mermaidConfig';

// Mermaid 12 gives flowchart, state, class, ER, sequence and requirement
// diagrams their own `look: 'neo'` default, and narrows flowchart and state
// labels (wrappingWidth 200 -> 120, minNodeWidth 120). Rendered through our
// site config, 28 of 103 sampled customer diagrams changed visibly: narrower,
// taller nodes that scale up to fill the macro. Pinning the Mermaid 11 values
// kept 102 of 103 unchanged. A diagram that asks for a look in its own front
// matter or init directive still gets it, on 11 and on 12.
describe('MERMAID_CONFIG keeps the Mermaid 11 look whatever Mermaid defaults to', () => {
  const pinned = ['flowchart', 'state', 'class', 'er', 'sequence', 'requirement'] as const;

  it.each(pinned)('%s diagrams use the classic look', (diagram) => {
    mermaid.initialize(MERMAID_CONFIG);
    expect((mermaid.mermaidAPI.getConfig() as any)[diagram]?.look).toBe('classic');
  });

  it.each(['flowchart', 'state'] as const)('%s labels wrap at 200px with no minimum node width', (diagram) => {
    mermaid.initialize(MERMAID_CONFIG);
    const config = (mermaid.mermaidAPI.getConfig() as any)[diagram];
    expect(config?.wrappingWidth).toBe(200);
    expect(config?.minNodeWidth).toBe(0);
  });

  it('lays state diagrams out with dagre, like flowcharts', () => {
    mermaid.initialize(MERMAID_CONFIG);
    const config = mermaid.mermaidAPI.getConfig() as any;
    expect(config.layout).toBe('dagre');
    expect(config.state?.layout).toBe('dagre');
  });

  it('leaves the site-wide look unset, so a diagram can still choose its own', () => {
    expect((MERMAID_CONFIG as any).look).toBeUndefined();
  });
});
