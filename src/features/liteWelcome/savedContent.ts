import { isSamplePageDiagramRaw } from '@/utils/samplePageContent'
import { requestConfluence } from '@forge/bridge'
import { WELCOME_CANDIDATE_LIMIT } from './pilot'

/** A complete bounded listing is required even when every returned row is an install sample. */
export function containsOnlyInstallSamples(response: unknown, linkHeader = ''): boolean {
  if (!response || typeof response !== 'object') return false
  const listing = response as {
    results?: Array<{ pageId?: unknown; body?: { raw?: { value?: unknown } } }>
    _links?: { next?: string }
  }
  return Array.isArray(listing.results) && listing.results.length < WELCOME_CANDIDATE_LIMIT
    && !listing._links?.next && !/rel\s*=\s*"?next\b/i.test(linkHeader)
    && listing.results.every((content) => isSamplePageDiagramRaw(content?.body?.raw?.value, content?.pageId))
}

export async function hasOnlyInstallSamples(type: string): Promise<boolean> {
  const query = new URLSearchParams({ type, 'body-format': 'raw', limit: String(WELCOME_CANDIDATE_LIMIT) })
  const response = await requestConfluence(`/wiki/api/v2/custom-content?${query}`, {
    headers: { Accept: 'application/json' },
  })
  return response.ok && containsOnlyInstallSamples(await response.json(), response.headers.get('link') ?? '')
}
