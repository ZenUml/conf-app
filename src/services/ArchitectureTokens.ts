import { callRemote } from '@/utils/requestUtil'
import { withTimeout } from '@/lib/withTimeout'
import type { RelatedResponse } from '../../functions/architecture-tokens/relatedResponse'

export class RelatedLookupError extends Error {
  constructor(public readonly kind: 'timeout' | 'network') {
    super(kind)
  }
}

/**
 * `pageId` is the page the reader is on: the backend lists the nearest few positions, and
 * without it the reader's own page can fall outside that slice. Options rather than
 * positional arguments — inserting a parameter ahead of `timeoutMs` silently retargeted it.
 */
export async function getRelatedDiagrams(
  customContentId: string,
  { pageId, timeoutMs = 8000 }: { pageId?: string; timeoutMs?: number } = {},
): Promise<RelatedResponse> {
  return withTimeout(
    callRemote(
      `/api/architecture-tokens/related?customContentId=${encodeURIComponent(customContentId)}`
        // the reader's page, so the nearest position survives the backend's slice
        + (pageId ? `&pageId=${encodeURIComponent(pageId)}` : ''),
      'GET',
    ),
    timeoutMs,
    () => new RelatedLookupError('timeout'),
  )
}
