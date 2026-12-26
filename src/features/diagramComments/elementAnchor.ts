// Pins that follow a diagram element (#1047, item 279).
//
// A pin always stores x %, y % and the diagram version. When the click lands on
// an element, it also stores that element's anchor: a key the diagram type can
// find again after an edit, and where in the element the click was. Each
// diagram type that supports this gives two operations; the rest of the pin
// code knows nothing about diagram types.
//
//   anchorAt(target)  the element a click landed on, as an anchor; null on empty space
//   find(anchor)      that element in the current render, and whether the match is
//                     certain; null when it is gone or changed
//
// Only ZenUML sequence diagrams have anchors so far. Every other type returns
// null, so its pins stay position pins.
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { boxOf, type Box } from './pinGeometry';
import { zenumlAnchors } from './zenumlAnchor';

/** Which element a pin is on: a type-specific key, opaque outside its type. */
export interface AnchorKey {
  /** Short code of the anchor type, for example 'zs' (ZenUML statement). */
  kind: string;
  key: string;
}

/** An element anchor as stored with a pin. */
export interface ElementAnchor extends AnchorKey {
  /** Where the click was in the element's box, in percent of its width and height (0..100). */
  ox: number;
  oy: number;
}

export interface FoundElement {
  element: Element;
  /** False when identical elements make the match a guess: the pin is drawn amber. */
  certain: boolean;
}

export interface ElementAnchors {
  anchorAt(target: Element): (AnchorKey & { element: Element }) | null;
  find(anchor: AnchorKey): FoundElement | null;
}

const NONE: ElementAnchors = { anchorAt: () => null, find: () => null };

/** The anchors of one diagram type in this macro. `code` returns the diagram source now. */
export function elementAnchorsFor(macroType: MacroTypeValue | string, root: Element, code: () => string): ElementAnchors {
  return macroType === 'sequence' ? zenumlAnchors(root, code) : NONE;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/** The anchor of a click at a client point on `element`. A point outside the box is clamped to its edge. */
export function anchorOf(key: AnchorKey, box: Box, clientX: number, clientY: number): ElementAnchor {
  const share = (n: number, start: number, size: number) => (size > 0 ? clamp(((n - start) / size) * 100) : 50);
  return { kind: key.kind, key: key.key, ox: share(clientX, box.left, box.width), oy: share(clientY, box.top, box.height) };
}

/** The client point of an anchor on its element's current box. */
export function pointOn(element: Element, anchor: ElementAnchor): { x: number; y: number } {
  const box = boxOf(element);
  return { x: box.left + (anchor.ox / 100) * box.width, y: box.top + (anchor.oy / 100) * box.height };
}
