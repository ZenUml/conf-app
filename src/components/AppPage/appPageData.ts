import globals from '@/model/globals'
import type { DiagramSearchHit } from '@/model/ApWrapper2'
import { forgeRequest } from '@/utils/requestUtil'

// Every read on this page runs as the viewer (requestConfluence from the
// iframe), so Confluence applies their permissions: a diagram on a page they
// cannot read never appears, and the counts are the counts they can see.

export const RECENT_ROWS = 5
// Hits whose page cannot be resolved are dropped, so ask for a few more.
const CANDIDATES = 8

function navigable(hits: DiagramSearchHit[] | undefined): DiagramSearchHit[] {
  return (hits || []).filter((h) => h && h.pageId && h.spaceKey).slice(0, RECENT_ROWS)
}

/** Diagrams the viewer created or edited, newest first. */
export async function loadMyDiagrams(): Promise<DiagramSearchHit[]> {
  return navigable(await globals.apWrapper.searchDiagramsForge({ mine: true, maxCandidates: CANDIDATES, withLastUpdater: true }))
}

/** Diagrams anyone on the site changed recently, as far as the viewer can see. */
export async function loadSiteRecent(): Promise<DiagramSearchHit[]> {
  return navigable(await globals.apWrapper.searchDiagramsForge({ maxCandidates: CANDIDATES, withLastUpdater: true }))
}

export interface SiteWeekStats {
  created: number
  updated: number
  /** The space with the most diagrams changed in the window, among up to 50 of them. */
  mostActiveSpace: string | null
}

// "Last 7 days", not the calendar week: startOfWeek() depends on the viewer's
// locale and would show 0 on a Monday morning.
const WINDOW = 'now("-7d")'

async function count(cql: string): Promise<number> {
  const body = await forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`)
  if (typeof body?.totalSize !== 'number') throw new Error('search answered without totalSize')
  return body.totalSize
}

/** Admin-only summary row. Throws when Confluence does not answer a count. */
export async function loadSiteWeekStats(): Promise<SiteWeekStats> {
  const types = `(${globals.apWrapper.buildDiagramSearchTypesClause()})`
  const [created, updated, recent] = await Promise.all([
    count(`${types} and created >= ${WINDOW}`),
    count(`${types} and lastmodified >= ${WINDOW}`),
    forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(`${types} and lastmodified >= ${WINDOW}`)}&limit=50&expand=content.space`),
  ])
  const bySpace = new Map<string, number>()
  for (const r of Array.isArray(recent?.results) ? recent.results : []) {
    const key = r?.content?.space?.key ?? r?.space?.key
    if (typeof key === 'string' && key) bySpace.set(key, (bySpace.get(key) ?? 0) + 1)
  }
  let mostActiveSpace: string | null = null
  let best = 0
  for (const [key, n] of bySpace) {
    if (n > best) { best = n; mostActiveSpace = key }
  }
  return { created, updated, mostActiveSpace }
}
