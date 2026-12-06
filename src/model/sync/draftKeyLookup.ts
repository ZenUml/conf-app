// ADR-0013 5.4 / 5.5: find the custom content a flagged macro (draftKey, no
// content id) refers to. Only among the HOST page's own custom-content
// children (ADR-0012 D1; never across pages), every diagram content type,
// following pagination. Two matches: the newest wins; the extras are left to
// the existing orphan cleanup.

export interface DraftKeyMatch {
  id: string;
  versionNumber?: number;
  /** Parsed raw body. */
  value: Record<string, any>;
  title?: string;
  raw: any;
}

export interface DraftKeyLookupDeps {
  request: (url: string) => Promise<any>;
  /** Fully qualified custom-content types to search. */
  contentTypes: string[];
  /** 'pages' or 'blogposts' (the host collection). */
  hostCollection?: 'pages' | 'blogposts';
  /** Safety cap on pages followed per type. */
  maxPages?: number;
}

export type DraftKeyLookupResult =
  | { status: 'found'; match: DraftKeyMatch; matchCount: number }
  | { status: 'not_found' }
  | { status: 'failed'; error: string };

function createdAtOf(child: any): number {
  const t = Date.parse(child?.version?.createdAt ?? child?.createdAt ?? '');
  return Number.isFinite(t) ? t : 0;
}

function newer(a: any, b: any): boolean {
  const ta = createdAtOf(a);
  const tb = createdAtOf(b);
  if (ta !== tb) return ta > tb;
  return Number(a?.id) > Number(b?.id);
}

/** Relative v2 path of the next page, from Confluence's `_links.next`. */
function nextPath(response: any): string | null {
  const next = response?._links?.next;
  if (typeof next !== 'string' || !next) return null;
  const at = next.indexOf('/api/v2/');
  return at >= 0 ? next.slice(at) : null;
}

/** The parsed body of `child` when it carries exactly this draftKey. */
function bodyWithDraftKey(child: any, draftKey: string): Record<string, any> | null {
  const raw = child?.body?.raw?.value;
  if (!child?.id || typeof raw !== 'string' || !raw.includes(draftKey)) return null;
  try {
    const value = JSON.parse(raw);
    return value?.draftKey === draftKey ? value : null;
  } catch {
    return null; // malformed body: not a match
  }
}

export async function findContentByDraftKey(
  pageId: string,
  draftKey: string,
  deps: DraftKeyLookupDeps,
): Promise<DraftKeyLookupResult> {
  const collection = deps.hostCollection ?? 'pages';
  const maxPages = deps.maxPages ?? 50;
  const matches: Array<{ child: any; value: Record<string, any> }> = [];
  try {
    for (const type of deps.contentTypes) {
      let url: string | null =
        `/api/v2/${collection}/${encodeURIComponent(pageId)}/custom-content?type=${encodeURIComponent(type)}&body-format=raw&limit=100`;
      for (let page = 0; url && page < maxPages; page++) {
        const response = await deps.request(url);
        if (response?.errors) {
          return { status: 'failed', error: JSON.stringify(response.errors).slice(0, 300) };
        }
        const results: any[] = Array.isArray(response?.results) ? response.results : [];
        for (const child of results) {
          const value = bodyWithDraftKey(child, draftKey);
          if (value) matches.push({ child, value });
        }
        url = nextPath(response);
      }
      // Review item 7: pages left unread after the cap are not an answer.
      // Without a match yet this is "failed", never "not found".
      if (url && matches.length === 0) {
        return { status: 'failed', error: `page cap reached (${maxPages} pages of ${type})` };
      }
    }
  } catch (e: any) {
    return { status: 'failed', error: String(e?.message ?? e).slice(0, 300) };
  }
  if (matches.length === 0) return { status: 'not_found' };
  let best = matches[0];
  for (const m of matches.slice(1)) if (newer(m.child, best.child)) best = m;
  return {
    status: 'found',
    matchCount: matches.length,
    match: {
      id: String(best.child.id),
      versionNumber: best.child?.version?.number,
      value: best.value,
      title: best.child?.title,
      raw: best.child,
    },
  };
}
