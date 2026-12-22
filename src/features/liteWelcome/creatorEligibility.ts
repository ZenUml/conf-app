import { requestConfluence } from '@forge/bridge'
import { isSamplePageDiagramRaw } from '@/services/MacroMetrics'

interface CreatorSearchResults {
  results?: Array<{ content?: { id?: unknown } }>
  size?: number
  totalSize?: number
  _links?: { next?: string }
}

/** Run as the signed-in viewer and only after a site has a welcome assignment. */
export async function checkWelcomeCreator(typesClause: string) {
  if (!typesClause) return 'creator_types_missing' as const
  const cql = `(${typesClause}) and creator = currentUser()`
  const params = new URLSearchParams({ cql, limit: '1', includeArchivedSpaces: 'true' })
  const response = await requestConfluence(`/wiki/rest/api/search?${params}`)
  if (!response.ok) return 'creator_failed' as const
  const search: CreatorSearchResults | null = await response.json()
  const hasNext = search?._links?.next || /rel\s*=\s*"?next\b/i.test(response.headers.get('link') ?? '')
  if (!Array.isArray(search?.results) || search.results.length > 1
    || search.size !== search.results.length || search.totalSize !== search.size
    || hasNext) return 'creator_inconclusive' as const
  if (search.results.length === 0) return 'eligible' as const

  // Only a sole install sample can turn a hit into a definitive "no".
  const id = search.results[0]?.content?.id
  if (typeof id !== 'string' || !/^\d+$/.test(id)) return 'creator_inconclusive' as const
  const detail = await requestConfluence(`/wiki/api/v2/custom-content/${id}?body-format=raw`)
  if (!detail.ok) return 'creator_failed' as const
  const content = await detail.json() as {
    id?: unknown
    body?: { raw?: { value?: unknown } }
    pageId?: unknown
  } | null
  if (content?.id !== id) return 'creator_inconclusive' as const
  const raw = content.body?.raw?.value
  if (isSamplePageDiagramRaw(raw, content.pageId)) return 'eligible' as const
  const numericId = (value: unknown) =>
    (typeof value === 'string' || typeof value === 'number') && /^\d+$/.test(String(value))
  if (typeof raw !== 'string' || !raw.trim() || !numericId(content.pageId)) return 'creator_inconclusive' as const
  if (raw.includes('samplePageId')) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && 'samplePageId' in parsed && !numericId(parsed.samplePageId)) {
        return 'creator_inconclusive' as const
      }
    } catch {
      return 'creator_inconclusive' as const
    }
  }
  return 'already_created' as const
}
