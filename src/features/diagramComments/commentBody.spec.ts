import { describe, expect, it } from 'vitest'
import { buildCommentAdf, newNonce, readComment } from './commentBody'

const HREF = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title?zenumlDiagram=9&zenumlLocal=L1&zn=abc'
const link = { href: HREF, label: 'Diagram: Checkout flow' }
const raw = (adf: any) => ({ id: 'c1', authorId: 'u1', createdAt: '2026-12-10T01:00:00.000Z', adf })

describe('buildCommentAdf', () => {
  it('puts the mention first, keeps paragraphs and line breaks, and ends with the back-link line', () => {
    const adf = buildCommentAdf({ text: 'Is step 3 right?\nThe arrow\n\nThanks', mention: { accountId: 'a1', displayName: 'Ada' }, link })
    expect(adf.content).toEqual([
      { type: 'paragraph', content: [
        { type: 'mention', attrs: { id: 'a1', text: '@Ada' } },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'Is step 3 right?' },
        { type: 'hardBreak' },
        { type: 'text', text: 'The arrow' },
      ] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Thanks' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Diagram: Checkout flow', marks: [{ type: 'link', attrs: { href: HREF } }] }] },
    ])
  })

  it('has no mention node when there is no one to mention', () => {
    const adf = buildCommentAdf({ text: 'Hello', mention: null, link })
    expect(JSON.stringify(adf)).not.toContain('mention')
  })
})

describe('readComment', () => {
  it('reads back what buildCommentAdf wrote: the text without the link line, the diagram and the nonce', () => {
    const adf = buildCommentAdf({ text: 'Is step 3 right?\n\nThanks', mention: { accountId: 'a1', displayName: 'Ada' }, link })
    expect(readComment(raw(adf))).toEqual({
      id: 'c1', authorId: 'u1', createdAt: '2026-12-10T01:00:00.000Z',
      text: '@Ada Is step 3 right?\nThanks', diagramId: '9', nonce: 'abc',
    })
  })

  it('is null for a page comment that links to no diagram', () => {
    const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'see', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }] }] }
    expect(readComment(raw(adf))).toBeNull()
  })
})

describe('newNonce', () => {
  it('is 8 characters and differs between calls', () => {
    expect(newNonce()).toMatch(/^[0-9a-f]{8}$/)
    expect(newNonce()).not.toBe(newNonce())
  })
})
