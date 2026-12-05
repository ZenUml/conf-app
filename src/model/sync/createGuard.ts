// ADR-0013 5.5, review items 6 and 10: look up by draftKey before EVERY create
// attempt, including the first. Content already carrying the key is reused
// when it is the same diagram (an earlier attempt landed although its answer
// was lost). Anything else never creates blind:
// - different content carries the key  -> DraftKeyFoundDifferentError
// - the lookup itself failed           -> DraftKeyLookupFailedError
// Both are thrown so Publish commits a local copy instead (it is never
// refused, P1); the author's background sync then creates, finds it synced,
// or offers the conflict.

import type { DraftKeyLookupResult } from './draftKeyLookup';
import { sameDiagramContent } from './backgroundSync';

export class DraftKeyLookupFailedError extends Error {
  constructor(detail: string) {
    super(`draftKey lookup failed before create: ${detail}`);
    this.name = 'DraftKeyLookupFailedError';
  }
}

export class DraftKeyFoundDifferentError extends Error {
  readonly foundId: string;
  constructor(foundId: string) {
    super(`different content already carries this draftKey (${foundId})`);
    this.name = 'DraftKeyFoundDifferentError';
    this.foundId = foundId;
  }
}

export interface CreateGuardInput {
  /** True when this Publish creates content (no content id yet). */
  isCreate: () => boolean;
  draftKey: () => string | undefined;
  pageId: () => string | undefined;
  /** The diagram about to be created. */
  body: () => Record<string, any>;
  findByDraftKey: (pageId: string, draftKey: string) => Promise<DraftKeyLookupResult>;
}

export function guardCreateRetries(save: () => Promise<string>, input: CreateGuardInput): () => Promise<string> {
  return async () => {
    const draftKey = input.draftKey();
    const pageId = input.pageId();
    if (input.isCreate() && draftKey && pageId && pageId !== '0') {
      const found = await input.findByDraftKey(pageId, draftKey);
      if (found.status === 'failed') throw new DraftKeyLookupFailedError(found.error);
      if (found.status === 'found') {
        if (sameDiagramContent(found.match.value, input.body())) return found.match.id;
        throw new DraftKeyFoundDifferentError(found.match.id);
      }
    }
    return save();
  };
}
