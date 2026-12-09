// Open a page from a diagram link and land on the diagram (#1047, step 1).
//
// A link to one diagram on a page is the page url plus:
//
//   zenumlDiagram=<customContentId>  marks the link as ours; without it nothing happens
//   zenumlLocal=<macro localId>      which macro on the page to reveal
//   dv=<diagram version>, zn=<nonce> optional; they tell two links to the same macro apart
//
// Every macro reads its page url from forgeContext.extension.location (it keeps the
// query string through Confluence's redirect to the titled url, checked on lite-stg
// 2026-12-09). The macro whose localId is `zenumlLocal` scrolls the page to itself
// and rings, once per tab per link. A normal page load costs one string search:
// this module is imported statically, and the reveal code only loads for a link.
import { isEditorMode, isFullscreenMode } from '@/model/globals/forgeGlobal';

const P_DIAGRAM = 'zenumlDiagram';
const P_LOCAL = 'zenumlLocal';
const P_VERSION = 'dv';
const P_NONCE = 'zn';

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
  extension?: { location?: string };
}

/** Scroll to and ring this macro when the page was opened from a link to it. */
export async function revealFromDiagramLink(context: LinkContext | undefined): Promise<void> {
  const key = linkRevealKey(context?.extension?.location, context?.localId);
  if (!key) return;
  // A page view only: the editor must not move, and Fullscreen has no page to scroll.
  if ((await isEditorMode()) || (await isFullscreenMode())) return;

  // sessionStorage is shared by every macro iframe on the page, so the key carries the localId.
  const guard = GUARD_PREFIX + key;
  if (window.sessionStorage.getItem(guard)) return;
  window.sessionStorage.setItem(guard, '1');

  const { settled, revealThisMacro, followThisMacro } = await import('@/utils/byline/revealDiagram');
  await settled();
  revealThisMacro();
  followThisMacro();
}
