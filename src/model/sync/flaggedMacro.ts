// ADR-0013 5.4: a flagged macro (draftKey in its config, no content id) is
// looked up by draftKey among the HOST page's custom content only. Found: it
// renders and edits like any other macro. Not found: nothing is visible to
// anyone except the author's own browser, which still holds the local copy.
//
// Memoized per iframe: the viewer, the in-viewer Edit click and the editor
// open in this iframe all ask the same question once.

import { findContentByDraftKey, type DraftKeyLookupResult } from './draftKeyLookup';
import { readDraftKey } from './draftKey';

export interface FlaggedMacroResolution {
  /** The macro's draftKey (config, or the modal context an Edit click forwarded). */
  draftKey: string | null;
  /** draftKey and no content id: the page does not know the content yet. */
  flagged: boolean;
  /** Content id found by draftKey on the host page. */
  foundId?: string;
  lookup: 'found' | 'not_found' | 'failed' | 'skipped';
  matchCount?: number;
}

export interface FlaggedMacroDeps {
  request: (url: string) => Promise<any>;
  contentTypes: () => string[];
}

let memo: { key: string; promise: Promise<FlaggedMacroResolution> } | null = null;

export function resetFlaggedMacroResolution(): void {
  memo = null;
}

export function draftKeyFromContext(context: any): string | null {
  return readDraftKey(context?.extension?.config) ?? readDraftKey(context?.extension?.modal);
}

function hasContentId(context: any): boolean {
  return !!(context?.extension?.config?.customContentId || context?.extension?.modal?.customContentId);
}

export function resolveFlaggedMacro(context: any, deps: FlaggedMacroDeps): Promise<FlaggedMacroResolution> {
  const draftKey = draftKeyFromContext(context);
  const pageId = context?.extension?.content?.id;
  const flagged = !!draftKey && !hasContentId(context);
  const key = `${draftKey}|${pageId}|${flagged}`;
  if (memo?.key === key) return memo.promise;
  const promise = (async (): Promise<FlaggedMacroResolution> => {
    if (!flagged || !draftKey) return { draftKey, flagged, lookup: 'skipped' };
    if (!pageId || String(pageId) === '0') return { draftKey, flagged, lookup: 'not_found' };
    const hostCollection = context?.extension?.content?.type === 'blogpost' ? 'blogposts' : 'pages';
    const lookup = () => findContentByDraftKey(String(pageId), draftKey, {
      request: deps.request,
      contentTypes: deps.contentTypes(),
      hostCollection,
    });
    // One retry: a failed lookup must never be mistaken for "not on the page".
    let result: DraftKeyLookupResult = await lookup();
    if (result.status === 'failed') result = await lookup();
    if (result.status === 'found') {
      return { draftKey, flagged, foundId: result.match.id, lookup: 'found', matchCount: result.matchCount };
    }
    return { draftKey, flagged, lookup: result.status };
  })();
  memo = { key, promise };
  return promise;
}

/**
 * An editor opened on a flagged macro whose lookup FAILED (not "not found")
 * cannot know whether the content exists. Opening it as a new diagram and
 * publishing would create a newer content with the same draftKey that
 * supersedes the real one, so Publish is refused there (E2: a dangerous write
 * may be refused) — unless this browser holds the author's own copy, which is
 * the latest content anyway.
 */
export function editorBlockForFlaggedLookup(
  resolution: Pick<FlaggedMacroResolution, 'flagged' | 'lookup'>,
  hasOwnLocalCopy: boolean,
): 'draft-key-lookup-failed' | null {
  return resolution.flagged && resolution.lookup === 'failed' && !hasOwnLocalCopy ? 'draft-key-lookup-failed' : null;
}
