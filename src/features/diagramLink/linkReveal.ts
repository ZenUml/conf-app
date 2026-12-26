// Open a page from a diagram link and land on the diagram (#1047, step 1).
//
// A link to one diagram on a page is the page url plus:
//
//   zenumlDiagram=<customContentId>  marks the link as ours; without it nothing happens
//   zenumlLocal=<macro localId>      which macro on the page to reveal
//   dv=<diagram version>, zn=<nonce> optional; they tell two links to the same macro apart
//
// A diagram comment's link also carries its pin (#1047, pins):
//
//   px, py   the pin's position in percent of the rendered diagram's own box
//   gp       optional: the draw.io / Graph page the pin was placed on (0-based)
//   ml       optional: 'r' when placed on Mermaid's Refined layout
//   ek, ea   optional: the element the pin is on, its anchor type and key (item 279;
//            see features/diagramComments/elementAnchor)
//   eo       with ek and ea: where in the element, "ox,oy" in percent of its box
//
// Links are read by parameter name only. An unknown parameter is ignored, and a
// pin whose anchor is incomplete reads as a position pin.
//
// Every macro reads its page url from forgeContext.extension.location (it keeps the
// query string through Confluence's redirect to the titled url, checked on lite-stg
// 2026-12-09). The macro whose localId is `zenumlLocal` scrolls the page to itself
// and rings, once per tab per link. A normal page load costs one string search:
// this module is imported statically, and the reveal code only loads for a link.
import { isEditorMode, isFullscreenMode } from '@/model/globals/forgeGlobal';
import type { ElementAnchor } from '@/features/diagramComments/elementAnchor';

const P_DIAGRAM = 'zenumlDiagram';
const P_LOCAL = 'zenumlLocal';
const P_VERSION = 'dv';
const P_NONCE = 'zn';
const P_X = 'px';
const P_Y = 'py';
const P_GRAPH_PAGE = 'gp';
const P_LAYOUT = 'ml';
const P_ANCHOR_KIND = 'ek';
const P_ANCHOR_KEY = 'ea';
const P_ANCHOR_OFFSET = 'eo';

/** Where a comment's pin sits: a share of the rendered diagram's box, and the diagram it was placed on. */
export interface PinPosition {
  /** 0..100, percent of the diagram's width from its left edge. */
  x: number;
  /** 0..100, percent of the diagram's height from its top edge. */
  y: number;
  /** The diagram (custom content) version the pin was placed on. */
  dv?: number;
  /** draw.io / Graph: the page index the pin was placed on. */
  graphPage?: number;
  /** Mermaid: placed on the Refined layout. */
  refined?: boolean;
  /** The element the pin was placed on; absent for a pin on empty space or a type without anchors. */
  anchor?: ElementAnchor;
}

export interface DiagramLinkData {
  diagramId: string;
  nonce: string | null;
  /** Null for a link without a valid position: a list-only comment. */
  pin: PinPosition | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const isPercent = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

function readPercent(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const n = Number(value);
  return isPercent(n) ? n : null;
}

function readCount(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

function readAnchor(params: URLSearchParams): ElementAnchor | null {
  const kind = params.get(P_ANCHOR_KIND);
  const key = params.get(P_ANCHOR_KEY);
  const [ox, oy, extra] = (params.get(P_ANCHOR_OFFSET) ?? '').split(',').map(readPercent);
  if (!kind || !key || ox == null || oy == null || extra !== undefined) return null;
  return { kind, key, ox, oy };
}

/**
 * A pin stored as data (the page property's moved pins), checked with the
 * same rules as a pin read from a link: x and y 0..100, dv and graphPage
 * whole numbers from 0, refined only when true, an element anchor only when
 * complete. Null when x or y fails.
 */
export function readPinPosition(value: unknown): PinPosition | null {
  const pin = value as Partial<PinPosition> | null;
  if (!pin || typeof pin !== 'object' || !isPercent(pin.x) || !isPercent(pin.y)) return null;
  return {
    x: pin.x,
    y: pin.y,
    ...(isCount(pin.dv) ? { dv: pin.dv } : {}),
    ...(isCount(pin.graphPage) ? { graphPage: pin.graphPage } : {}),
    ...(pin.refined === true ? { refined: true } : {}),
    ...(isAnchor(pin.anchor) ? { anchor: { kind: pin.anchor.kind, key: pin.anchor.key, ox: pin.anchor.ox, oy: pin.anchor.oy } } : {}),
  };
}

function isAnchor(value: unknown): value is ElementAnchor {
  const a = value as Partial<ElementAnchor> | null;
  return !!a && typeof a === 'object' && typeof a.kind === 'string' && !!a.kind
    && typeof a.key === 'string' && !!a.key && isPercent(a.ox) && isPercent(a.oy);
}

/** A link to one macro on a page: the page url without its query or hash, plus the link params. */
export function diagramLink(
  pageUrl: string,
  link: { diagramId: string; localId: string; nonce: string | null; pin?: PinPosition | null },
): string {
  const page = new URL(pageUrl);
  const out = new URL(page.origin + page.pathname);
  out.searchParams.set(P_DIAGRAM, link.diagramId);
  out.searchParams.set(P_LOCAL, link.localId);
  if (link.nonce) out.searchParams.set(P_NONCE, link.nonce);
  const pin = link.pin;
  if (pin) {
    out.searchParams.set(P_X, String(round2(pin.x)));
    out.searchParams.set(P_Y, String(round2(pin.y)));
    if (pin.dv !== undefined) out.searchParams.set(P_VERSION, String(pin.dv));
    if (pin.graphPage !== undefined) out.searchParams.set(P_GRAPH_PAGE, String(pin.graphPage));
    if (pin.refined) out.searchParams.set(P_LAYOUT, 'r');
    if (pin.anchor) {
      out.searchParams.set(P_ANCHOR_KIND, pin.anchor.kind);
      out.searchParams.set(P_ANCHOR_KEY, pin.anchor.key);
      out.searchParams.set(P_ANCHOR_OFFSET, `${round2(pin.anchor.ox)},${round2(pin.anchor.oy)}`);
    }
  }
  return out.toString();
}

/** What a link names, or null when it is not a diagram link. Unknown parameters are ignored. */
export function readDiagramLink(href: string): DiagramLinkData | null {
  if (!href.includes(`${P_DIAGRAM}=`) || !URL.canParse(href)) return null;
  const params = new URL(href).searchParams;
  const diagramId = params.get(P_DIAGRAM);
  if (!diagramId) return null;
  const x = readPercent(params.get(P_X));
  const y = readPercent(params.get(P_Y));
  const dv = readCount(params.get(P_VERSION));
  const graphPage = readCount(params.get(P_GRAPH_PAGE));
  const anchor = readAnchor(params);
  const pin: PinPosition | null = x === null || y === null ? null : {
    x,
    y,
    ...(dv !== undefined ? { dv } : {}),
    ...(graphPage !== undefined ? { graphPage } : {}),
    ...(params.get(P_LAYOUT) === 'r' ? { refined: true } : {}),
    ...(anchor ? { anchor } : {}),
  };
  return { diagramId, nonce: params.get(P_NONCE), pin };
}

/** The nonce of the comment a page url links to on THIS macro, so the macro can open that thread. */
export function linkedThreadNonce(location: string | undefined, localId: string | undefined): string | null {
  if (!location || !localId || !location.includes(`${P_DIAGRAM}=`) || !URL.canParse(location)) return null;
  const params = new URL(location).searchParams;
  return params.get(P_LOCAL) === localId ? params.get(P_NONCE) : null;
}

/** sessionStorage prefix: one reveal per tab, kept across a reload of the same link. */
const GUARD_PREFIX = 'zenumlLinkReveal:';

/** The once-per-tab key when the page url links to THIS macro, else null. */
export function linkRevealKey(location: string | undefined, localId: string | undefined): string | null {
  if (!location || !localId || !location.includes(`${P_DIAGRAM}=`)) return null;
  const params = new URL(location).searchParams;
  if (!params.get(P_DIAGRAM) || params.get(P_LOCAL) !== localId) return null;
  return `${localId}|${params.get(P_NONCE) ?? params.get(P_VERSION) ?? ''}`;
}

interface LinkContext {
  localId?: string;
  extension?: { location?: string; isEditing?: boolean };
}

/**
 * Scroll to and ring this macro when the page was opened from a link to it.
 * `navigated`: the reader just clicked the link in this tab (F1, seen by
 * locationWatch), so reveal even when this tab already revealed that link.
 */
export async function revealFromDiagramLink(context: LinkContext | undefined, options: { navigated?: boolean } = {}): Promise<void> {
  const key = linkRevealKey(context?.extension?.location, context?.localId);
  if (!key) return;
  // A page view only: the editor must not move, and Fullscreen has no page to scroll.
  if ((await isEditorMode()) || (await isFullscreenMode())) return;

  // sessionStorage is shared by every macro iframe on the page, so the key carries the localId.
  const guard = GUARD_PREFIX + key;
  if (!options.navigated && window.sessionStorage.getItem(guard)) return;
  window.sessionStorage.setItem(guard, '1');

  const { settled, revealThisMacro, followThisMacro } = await import('@/utils/byline/revealDiagram');
  await settled();
  revealThisMacro();
  followThisMacro();
}

/**
 * In a page view, follow later same-tab clicks on links to this page (F1): the
 * macro is not reloaded then, so read the page url again and reveal this macro
 * when a new url names it. Diagram comments listen too (onPageLocation).
 */
export async function followDiagramLinks(context: LinkContext | undefined): Promise<void> {
  if (!context?.localId || !context.extension || context.extension.isEditing === true) return;
  if ((await isEditorMode()) || (await isFullscreenMode())) return;
  const { followPageLocation, onPageLocation } = await import('./locationWatch');
  onPageLocation(location => {
    void revealFromDiagramLink({ ...context, extension: { ...context.extension, location } }, { navigated: true });
  });
  followPageLocation(context.extension.location, async () => {
    const { view } = await import('@forge/bridge');
    return ((await view.getContext()) as LinkContext | undefined)?.extension?.location;
  });
}
