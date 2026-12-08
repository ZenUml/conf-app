// Look up the title and absolute URL of many Confluence pages with the bulk
// v2 endpoint (`GET /wiki/api/v2/pages?id=…`, up to 250 ids per call).
//
// The AsyncAPI dashboard used to fetch `/pages/{id}` once per parent page, all
// in parallel. That was tolerable while searchCustomContent returned at most
// 250 docs; now that it pages up to 2000, one call per page would be up to
// 2000 concurrent requests. The bulk response carries the wiki root once in
// its top-level `_links.base` and each page's `_links.webui`.
//
// Pages the endpoint does not return (deleted, no permission) are simply
// absent from the result. A failed chunk leaves its ids absent too, so the
// caller falls back to "Page {id}" for those cards rather than failing the
// whole dashboard.

import { derivePageUrl } from './derivePageUrl'

export const PAGE_META_CHUNK_SIZE = 250

export interface PageMeta {
  title?: string
  url?: string
}

export type ConfluenceGet = (path: string) => Promise<any>

export async function fetchPageMetaBulk(
  pageIds: string[],
  get: ConfluenceGet,
): Promise<Map<string, PageMeta>> {
  const out = new Map<string, PageMeta>()
  const ids = [...new Set(pageIds.filter(Boolean))]
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += PAGE_META_CHUNK_SIZE) {
    chunks.push(ids.slice(i, i + PAGE_META_CHUNK_SIZE))
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const qs = chunk.map((id) => `id=${encodeURIComponent(id)}`).join('&')
        const resp = await get(`/wiki/api/v2/pages?${qs}&limit=${PAGE_META_CHUNK_SIZE}`)
        const base = resp?._links?.base
        for (const p of resp?.results || []) {
          if (!p?.id) continue
          const title = p.title as string | undefined
          const url = derivePageUrl({ _links: { base, webui: p._links?.webui } })
          if (title || url) out.set(String(p.id), { title, url })
        }
      } catch {
        // Leave this chunk's ids absent; the caller shows "Page {id}".
      }
    }),
  )
  return out
}
