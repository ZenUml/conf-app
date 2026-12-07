import type { MermaidConfig } from 'mermaid';

/**
 * The only Mermaid site config in this iframe. `initialize()` in Mermaid 11 is
 * not a merge: it resets to Mermaid's defaults and applies just what it is
 * given, so a second call anywhere silently drops these settings (#931).
 *
 * Its own module, free of loadMermaid's imports, so tests can initialize
 * Mermaid with this exact object instead of a copy.
 *
 * Typed as MermaidConfig because Mermaid 11's types predate the per-diagram
 * `look` keys below; Mermaid 11 ignores them at runtime.
 */
export const MERMAID_CONFIG = Object.freeze({
  // Every render is initiated explicitly. Auto-start also scans the
  // document and can overlap our render queue with an untracked pass.
  startOnLoad: false,
  theme: 'neutral',
  // Mermaid 12 changed the default from dagre to elk. Flowchart inline edit
  // and the source caret refuse ELK output (getFlowchartSourceMap), so an
  // unset layout made every flowchart read-only under Mermaid 12 (#1299).
  // dagre is Mermaid 11's default, so on 11 this changes nothing. A diagram
  // that asks for ELK in its own front matter or directive still gets it.
  layout: 'dagre',
  // Mermaid 12 also gives these diagram types their own `look: 'neo'` and
  // narrows flowchart and state labels (wrappingWidth 120, minNodeWidth 120).
  // On 103 sampled customer diagrams that changed 28 visibly: narrower,
  // taller nodes that then scale up to fill the macro. These are Mermaid 11's
  // values, so on 11 nothing changes. The site-wide `look` stays unset: a
  // diagram that asks for neo or handDrawn in its own front matter or init
  // directive still gets it, on 11 and on 12.
  flowchart: Object.freeze({ look: 'classic', wrappingWidth: 200, minNodeWidth: 0 }),
  state: Object.freeze({ look: 'classic', layout: 'dagre', wrappingWidth: 200, minNodeWidth: 0 }),
  class: Object.freeze({ look: 'classic' }),
  er: Object.freeze({ look: 'classic' }),
  sequence: Object.freeze({ look: 'classic' }),
  requirement: Object.freeze({ look: 'classic' }),
} as MermaidConfig);
