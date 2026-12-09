// Where a pin goes on screen (#1047, pins).
//
// A pin is stored as a share of the rendered diagram's own box: x % from its
// left edge, y % from its top. The box is the drawing itself, never the macro
// iframe, the viewport or the visible part of a zoomed view, so the same point
// on the diagram gives the same numbers at any zoom, pan or macro width.
//
// Each renderer owns a different DOM, so each has its own "content" element
// (what moves and scales with the drawing) and "clip" element (the window the
// reader sees it through; pins outside it are hidden).
//
//   Mermaid, PlantUML   svg-pan-zoom moves `.svg-pan-zoom_viewport` inside the <svg>
//   Sequence (ZenUML)   the `.frame` that DiagramTransformViewport scales with a CSS transform
//   draw.io / Graph     mxGraph redraws its <svg>; the first <g> holds the drawing

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Percent {
  x: number;
  y: number;
}

export interface DiagramSurface {
  content: Element;
  clip: Element;
}

const SURFACES: Array<{ content: string; clip: string }> = [
  { content: '.svg-pan-zoom_viewport', clip: '.diagram-viewport' },
  { content: '.transform-viewport-content .zenuml .frame', clip: '.transform-viewport' },
  { content: '.graph-viewer-canvas svg > g', clip: '.graph-viewport' },
];

/** The drawing and its window in this macro, or null before it has rendered (or for a type without pins). */
export function findDiagramSurface(root: Element | Document = document): DiagramSurface | null {
  for (const surface of SURFACES) {
    const content = root.querySelector(surface.content);
    const clip = content?.closest(surface.clip);
    if (content && clip) return { content, clip };
  }
  return null;
}

export function boxOf(element: Element): Box {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** The point's share of the box, in percent; null when the box has no size or the point is outside it. */
export function toPercent(box: Box, clientX: number, clientY: number): Percent | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const x = ((clientX - box.left) / box.width) * 100;
  const y = ((clientY - box.top) / box.height) * 100;
  if (x < 0 || x > 100 || y < 0 || y > 100) return null;
  return { x, y };
}

/** Where a stored share of the box is on screen now. */
export function toClient(box: Box, pin: Percent): { x: number; y: number } {
  return { x: box.left + (pin.x / 100) * box.width, y: box.top + (pin.y / 100) * box.height };
}

export function contains(box: Box, point: { x: number; y: number }): boolean {
  return point.x >= box.left && point.x <= box.left + box.width && point.y >= box.top && point.y <= box.top + box.height;
}

export type Side = 'right' | 'left';

/**
 * Where a card of `card` size opens beside an anchor inside `room` (the macro
 * iframe's visible area): right of the anchor, flipped left near the right
 * edge, and moved up near the bottom. Null when it fits on neither side: the
 * thread then opens in the Forge modal.
 */
export function placeCard(
  anchor: { x: number; y: number },
  card: { width: number; height: number },
  room: { width: number; height: number },
  gap = 16,
): { left: number; top: number; side: Side } | null {
  if (card.height > room.height) return null;
  let side: Side;
  let left: number;
  if (anchor.x + gap + card.width <= room.width) {
    side = 'right';
    left = anchor.x + gap;
  } else if (anchor.x - gap - card.width >= 0) {
    side = 'left';
    left = anchor.x - gap - card.width;
  } else {
    return null;
  }
  const top = Math.max(0, Math.min(anchor.y - 20, room.height - card.height));
  return { left, top, side };
}
