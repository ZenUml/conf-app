import { describe, expect, it } from 'vitest'
import { diagramReturnPath, parseFullscreenSource } from './fullscreenSource'

describe('Fullscreen Plan and usage source', () => {
  it('takes only finite scenarios and a numeric return page from Forge location', () => {
    const source = parseFullscreenSource('https://example.atlassian.net/wiki/apps/app/env/zenuml-plan-usage?source=fullscreen_recovery&request=untrusted&scenes=present,other,present,arbitrary&page_id=12345&space_key=SPACE%20A')
    expect(source).toEqual({ scenarios: ['present', 'other'], pageId: '12345', spaceKey: 'SPACE A' })
    expect(diagramReturnPath(source!)).toBe('/wiki/pages/viewpage.action?pageId=12345')
  })

  it('rejects other sources and unsafe return ids', () => {
    expect(parseFullscreenSource('https://example.atlassian.net/wiki/apps/x?source=other')).toBeNull()
    expect(parseFullscreenSource('https://example.atlassian.net/wiki/apps/x?source=fullscreen_recovery&page_id=123%26evil%3D1')).toEqual({ scenarios: [] })
    expect(parseFullscreenSource('not a URL')).toBeNull()
  })
})

describe('parseAppPageView', () => {
  it('reads the app page deep links and nothing else', async () => {
    const { parseAppPageView } = await import('./fullscreenSource')
    const base = 'https://example.atlassian.net/wiki/apps/app/env/zenuml-plan-usage'
    expect(parseAppPageView(`${base}?view=request_full&source=app_page`)).toBe('request_full')
    expect(parseAppPageView(`${base}?view=locations&source=app_page`)).toBe('locations')
    expect(parseAppPageView(`${base}?view=request_full`)).toBeNull()
    expect(parseAppPageView(`${base}?view=other&source=app_page`)).toBeNull()
    expect(parseAppPageView(undefined)).toBeNull()
  })
})
