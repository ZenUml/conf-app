import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claimGalleryVisit, createGalleryHandoff, originalPagePath, readGalleryEntry } from './navigation'

const identity = { cloudId: 'site-a', accountId: 'member-a' }
const returnPath = '/wiki/spaces/DEMO/pages/42/Order+guide'
const gallery = '/wiki/apps/demo-app/demo-env/zenuml-diagram-gallery'
const origin = 'https://example.atlassian.net'
function navigation(type: 'navigate' | 'reload') {
  return { name: '', entryType: 'navigation', startTime: 0, duration: 0, toJSON: () => ({}), type }
}

const today = Date.parse('2026-12-19T03:00:00Z')

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([navigation('navigate')])
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_key: string, fn: () => unknown) => fn() } })
})
afterEach(() => vi.restoreAllMocks())

describe('Lite gallery navigation', () => {
  it('keeps the original page path and drops private URL parameters', () => {
    expect(originalPagePath(origin + returnPath + '?token=private#section', '42')).toBe(returnPath)
    expect(originalPagePath(origin + '/wiki/spaces/DEMO/pages/edit-v2/42', '42')).toBeNull()
    expect(originalPagePath(origin + returnPath, '43')).toBeNull()
  })

  it('accepts an opening handoff for the same tab, site and account only', () => {
    const url = origin + createGalleryHandoff(identity, gallery, returnPath)
    expect(readGalleryEntry(identity, url)).toEqual({ source: 'welcome', welcomeLink: true, returnPath })
    expect(readGalleryEntry({ ...identity, cloudId: 'site-b' }, url)).toEqual({ source: 'direct', welcomeLink: true })
    expect(readGalleryEntry({ ...identity, accountId: 'member-b' }, url).returnPath).toBeUndefined()
    sessionStorage.clear()
    expect(readGalleryEntry(identity, url)).toEqual({ source: 'direct', welcomeLink: true })
  })

  it('counts a cross-day independent visit from a new tab without counting refresh or a copied welcome link', async () => {
    const handoffUrl = origin + createGalleryHandoff(identity, gallery, returnPath)
    expect(await claimGalleryVisit(identity, readGalleryEntry(identity, handoffUrl), today)).toBe(false)
    expect(await claimGalleryVisit(identity, readGalleryEntry(identity, handoffUrl), today)).toBeNull()
    sessionStorage.clear()
    expect(await claimGalleryVisit(identity, readGalleryEntry(identity, handoffUrl), today)).toBeNull()
    const direct = readGalleryEntry(identity, origin + gallery)
    expect(await claimGalleryVisit(identity, direct, today)).toBeNull()
    sessionStorage.clear()
    vi.mocked(performance.getEntriesByType).mockReturnValueOnce([navigation('reload')])
    expect(await claimGalleryVisit(identity, direct, today + 86_400_000)).toBeNull()
    expect(await claimGalleryVisit(identity, direct, today + 86_400_000)).toBe(true)
    expect(await claimGalleryVisit(identity, direct, today + 2 * 86_400_000)).toBeNull()
  })
})
