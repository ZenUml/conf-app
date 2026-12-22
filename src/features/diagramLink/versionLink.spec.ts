import { describe, expect, it } from 'vitest'
import { historyLinkBase, historyPage, linkedVersion, versionLink } from './versionLink'

const context = {
  localId: 'macro-a', siteUrl: 'https://example.com',
  extension: { location: 'https://example.com/wiki/spaces/test/pages/12/Example?share=private#hash' },
}
const linked = (location: string) => ({ ...context, extension: { location } })

describe('Version history links', () => {
  it.each([{ to: 3 }, { from: 1, to: 3 }])('round trips a single version or pair with no page secrets: %o', selection => {
    const base = historyLinkBase(context, '123')!
    const url = versionLink(base, selection)
    expect(url).not.toMatch(/private|hash/)
    expect(linkedVersion(linked(url), '123')).toEqual(selection)
    expect(linkedVersion(linked(url), '456')).toBeUndefined()
    expect(linkedVersion({ ...linked(url), localId: 'macro-b' }, '123')).toBeUndefined()
    expect(linkedVersion({ ...context, extension: { location: url, modal: { macroMode: 'fullscreen' } } }, '123')).toBeUndefined()
    expect(historyLinkBase({ extension: { modal: { historyPage: historyPage(context) } } }, '123')).toBe(base)
  })
  it('preserves a required page ID and ignores untrusted or incomplete host data', () => {
    expect(historyPage({ ...context, extension: { content: { id: '42' } } })).toContain('viewpage.action?pageId=42')
    expect(historyPage(linked('https://other.example.com/'))).toBeUndefined()
    expect(historyPage(linked('not a URL'))).toBeUndefined()
    expect(historyPage({ ...context, localId: '' })).toBeUndefined()
  })
  it.each(['0', '1-1', '-1', '4-3', '1-2-3', '3.1', '9007199254740992'])('rejects invalid selection %s', selection => {
    const url = historyLinkBase(context, '123') + '&zenumlHistory=' + selection
    expect(linkedVersion(linked(url), '123')).toBeUndefined()
  })
})
