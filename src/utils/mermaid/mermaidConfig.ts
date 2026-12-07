/**
 * The only Mermaid site config in this iframe. `initialize()` in Mermaid 11 is
 * not a merge: it resets to Mermaid's defaults and applies just what it is
 * given, so a second call anywhere silently drops these settings (#931).
 *
 * Its own module, free of loadMermaid's imports, so tests can initialize
 * Mermaid with this exact object instead of a copy.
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
});
