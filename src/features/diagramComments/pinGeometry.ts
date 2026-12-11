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
//   draw.io / Graph     mxGraph redraws its <svg>; the first <g> holds the drawing (measured by its shapes)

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
  /** Measure the drawing by its shapes, not by `content`'s box (draw.io, see drawingBox). */
  byShapes?: boolean;
}

const SURFACES: Array<{ content: string; clip: string; byShapes?: boolean }> = [
  { content: '.svg-pan-zoom_viewport', clip: '.diagram-viewport' },
  { content: '.transform-viewport-content .zenuml .frame', clip: '.transform-viewport' },
  { content: '.graph-viewer-canvas svg > g', clip: '.graph-viewport', byShapes: true },
];

/** The drawing and its window in this macro, or null before it has rendered (or for a type without pins). */
export function findDiagramSurface(root: Element | Document = document): DiagramSurface | null {
  for (const surface of SURFACES) {
    const content = root.querySelector(surface.content);
    const clip = content?.closest(surface.clip);
    if (content && clip) return { content, clip, ...(surface.byShapes ? { byShapes: true } : {}) };
  }
  return null;
}

export function boxOf(element: Element): Box {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

const SHAPES = 'rect, path, ellipse, circle, polygon, polyline, line, image, text';

/**
 * The drawing's box. draw.io HTML labels are <foreignObject width="100%">, as
 * wide as the whole <svg>: in the box they made it follow the container, so a
 * docked list (a narrower container) moved every pin (N5). There the box is
 * the union of the shapes outside those labels.
 */
export function drawingBox(surface: DiagramSurface): Box {
  if (!surface.byShapes) return boxOf(surface.content);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const shape of surface.content.querySelectorAll(SHAPES)) {
    if (shape.closest('foreignObject')) continue;
    const r = shape.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    left = Math.min(left, r.left); top = Math.min(top, r.top);
    right = Math.max(right, r.left + r.width); bottom = Math.max(bottom, r.top + r.height);
  }
  return left === Infinity ? boxOf(surface.content) : { left, top, width: right - left, height: bottom - top };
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

export type Side = 'right' | 'left' | 'below' | 'above';

export interface CardPlace {
  left: number;
  top: number;
  side: Side;
  /** The macro height the card needs: more than room.height when the macro must grow while the card is open. */
  height: number;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

/**
 * Where a card of `card` size opens beside an anchor (the pin's centre) inside
 * `room` (the macro iframe's visible area). Owner's rule, 2026-12-10:
 *   1. right of the pin, else left (top moved up near the bottom);
 *   2. else below the pin, else above it, clamped horizontally inside the macro;
 *      never over the pin (`gap` from its centre);
 *   3. when the height is not enough, below anyway, with `height` saying how
 *      tall the macro must grow while the card is open;
 *   4. null (the Forge modal) only when the macro is narrower than the card.
 * Conf App division, 2026-12-10: a card covering another pin makes that pin
 * unclickable, so the first of these places that covers none of `pins`
 * (centres, `pinRadius` around them) and needs no growth wins; then the first
 * that covers none and grows the macro; when every one covers a pin, the rule
 * above stands.
 * `minTop`: where the drawing starts. A card never opens above it, over the
 * macro's title bar and toolbar (F17); in a macro shorter than the card it
 * starts there and the macro grows under it.
 */
export function placeCard(
  anchor: { x: number; y: number },
  card: { width: number; height: number },
  room: { width: number; height: number },
  gap = 16,
  pins: ReadonlyArray<{ x: number; y: number }> = [],
  pinRadius = 0,
  minTop = 0,
): CardPlace | null {
  if (card.width > room.width) return null;
  const fit = (left: number, top: number, side: Side): CardPlace => ({ left, top, side, height: Math.max(room.height, top + card.height) });
  const besideTop = clamp(anchor.y - 20, minTop, Math.max(minTop, room.height - card.height));
  const left = clamp(anchor.x - card.width / 2, 0, room.width - card.width);
  const below = anchor.y + gap;
  const above = anchor.y - gap - card.height;
  // In the order of the rule; the last one (below, growing the macro) always applies.
  const places: CardPlace[] = [];
  if (anchor.x + gap + card.width <= room.width) places.push(fit(anchor.x + gap, besideTop, 'right'));
  // A pin right of the room (under the Report a bug tab, R2): the card still ends inside the room.
  if (anchor.x - gap - card.width >= 0) places.push(fit(Math.min(anchor.x - gap - card.width, room.width - card.width), besideTop, 'left'));
  if (below + card.height <= room.height) places.push(fit(left, below, 'below'));
  if (above >= minTop) places.push(fit(left, above, 'above'));
  places.push(fit(left, below, 'below'));
  const covers = (place: CardPlace) => pins.some(pin =>
    pin.x >= place.left - pinRadius && pin.x <= place.left + card.width + pinRadius
    && pin.y >= place.top - pinRadius && pin.y <= place.top + card.height + pinRadius);
  const grows = (place: CardPlace) => place.height > room.height;
  return places.find(place => !covers(place) && !grows(place))
    ?? places.find(place => !covers(place))
    ?? places[0];
}
