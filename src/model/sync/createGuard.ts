// ADR-0013 5.5 / item 6: look up by draftKey before creating. A create retried
// after a timeout or a 5xx may already have landed in Confluence even though
// the answer never came back, so every retry of a create first asks the host
// page for content carrying this draftKey and reuses it instead of creating a
// duplicate.

import type { DraftKeyLookupResult } from './draftKeyLookup';

export interface CreateGuardInput {
  /** True when this Publish creates content (no content id yet). */
  isCreate: () => boolean;
  draftKey: () => string | undefined;
  pageId: () => string | undefined;
  findByDraftKey: (pageId: string, draftKey: string) => Promise<DraftKeyLookupResult>;
}

/** Wrap `save` so the 2nd and later attempts of a create look up by draftKey first. */
export function guardCreateRetries(save: () => Promise<string>, input: CreateGuardInput): () => Promise<string> {
  let attempt = 0;
  return async () => {
    attempt += 1;
    const draftKey = input.draftKey();
    const pageId = input.pageId();
    if (attempt > 1 && input.isCreate() && draftKey && pageId && pageId !== '0') {
      const found = await input.findByDraftKey(pageId, draftKey);
      if (found.status === 'found') return found.match.id;
    }
    return save();
  };
}
