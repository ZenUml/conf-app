import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeRequest = vi.fn()
vi.mock('@/utils/requestUtil', () => ({ forgeRequest: (...a: unknown[]) => forgeRequest(...a) }))
const searchDiagramsForge = vi.fn()
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { searchDiagramsForge: (...a: unknown[]) => searchDiagramsForge(...a), buildDiagramSearchTypesClause: () => 'type="t"' } },
}))
import { loadMyDiagrams, loadSiteRecent, loadSiteWeekStats } from './appPageData'

const hit = (id: string, over: Record<string, string> = {}) => ({ contentId: id, title: id, diagramType: 'sequence', spaceKey: 'ENG', pageId: `9${id}`, excerpt: '', lastModified: '', ...over })

describe('app page data', () => {
  beforeEach(() => {
    forgeRequest.mockReset()
    searchDiagramsForge.mockReset()
  })

  it('my diagrams: the viewer\'s own, with last updater, rows that can navigate, at most five', async () => {
    searchDiagramsForge.mockResolvedValue([hit('1'), hit('2', { pageId: '' }), hit('3'), hit('4'), hit('5'), hit('6'), hit('7')])
    const rows = await loadMyDiagrams()
    expect(searchDiagramsForge).toHaveBeenCalledWith({ mine: true, maxCandidates: 8, withLastUpdater: true })
    expect(rows.map((r) => r.contentId)).toEqual(['1', '3', '4', '5', '6'])
  })

  it('site recent: anyone\'s diagrams the viewer can read', async () => {
    searchDiagramsForge.mockResolvedValue([hit('1', { spaceKey: '' }), hit('2')])
    expect((await loadSiteRecent()).map((r) => r.contentId)).toEqual(['2'])
    expect(searchDiagramsForge).toHaveBeenCalledWith({ maxCandidates: 8, withLastUpdater: true })
  })

  it('weekly stats: two counts and the space with the most changes over the last 7 days', async () => {
    forgeRequest.mockImplementation(async (url: string) => {
      const cql = decodeURIComponent(url)
      if (cql.includes('created >= now("-7d")')) return { totalSize: 12, results: [] }
      if (url.includes('limit=1')) return { totalSize: 48, results: [] }
      return { results: [{ content: { space: { key: 'OPS' } } }, { content: { space: { key: 'ENG' } } }, { content: { space: { key: 'ENG' } } }] }
    })
    await expect(loadSiteWeekStats()).resolves.toEqual({ created: 12, updated: 48, mostActiveSpace: 'ENG' })
    expect(forgeRequest.mock.calls.map(([u]) => decodeURIComponent(u as string))).toEqual([
      expect.stringContaining('(type="t") and created >= now("-7d")'),
      expect.stringContaining('(type="t") and lastmodified >= now("-7d")&limit=1'),
      expect.stringContaining('lastmodified >= now("-7d")&limit=50&expand=content.space'),
    ])
  })

  it('weekly stats fail rather than show a wrong zero when a count is missing', async () => {
    forgeRequest.mockResolvedValue({ errors: [{ message: 'forbidden' }] })
    await expect(loadSiteWeekStats()).rejects.toThrow()
  })
})
