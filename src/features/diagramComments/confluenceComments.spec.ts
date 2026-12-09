import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCommentAdf } from './commentBody'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))

import { canCommentOn, commentHostOf, postDiagramComment, readDiagramComments, readUsers } from './confluenceComments'

const PAGE = { id: '123', kind: 'page' } as const
const BLOG = { id: '456', kind: 'blogpost' } as const
const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title'

const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })
const comment = (id: string, diagramId: string, nonce: string) => ({
  id,
  version: { authorId: `author-${id}`, createdAt: '2026-12-10T01:00:00.000Z' },
  body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
    text: `text ${id}`,
    mention: null,
    link: { href: `${PAGE_URL}?zenumlDiagram=${diagramId}&zenumlLocal=L1&zn=${nonce}`, label: 'Diagram' },
  })) } },
})
const plain = (id: string) => ({
  id,
  version: { authorId: 'x', createdAt: '2026-12-10T01:00:00.000Z' },
  body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }] }) } },
})

beforeEach(() => request.mockReset())

describe('commentHostOf', () => {
  it('is the page or blog post that holds the macro', () => {
    expect(commentHostOf({ extension: { content: { id: 123, type: 'page' } } })).toEqual({ id: '123', kind: 'page' })
    expect(commentHostOf({ extension: { content: { id: '456', type: 'blogpost' } } })).toEqual({ id: '456', kind: 'blogpost' })
  })
})

describe('canCommentOn', () => {
  it('is true when the operations include create comment', async () => {
    request.mockResolvedValue(res(200, { operations: [{ operation: 'read', targetType: 'page' }, { operation: 'create', targetType: 'comment' }] }))
    expect(await canCommentOn(BLOG)).toBe(true)
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/blogposts/456/operations', 'GET', undefined)
  })

  it('is false for a view-only reader', async () => {
    request.mockResolvedValue(res(200, { operations: [{ operation: 'read', targetType: 'page' }] }))
    expect(await canCommentOn(PAGE)).toBe(false)
  })

  it('throws when Confluence refuses the lookup', async () => {
    request.mockResolvedValue(res(500))
    await expect(canCommentOn(PAGE)).rejects.toThrow('Confluence answered 500')
  })
})

describe('readDiagramComments', () => {
  it('follows every next link and keeps only the comments that link to this diagram', async () => {
    request
      .mockResolvedValueOnce(res(200, { results: [comment('1', '9', 'a'), plain('2')], _links: { next: '/wiki/api/v2/pages/123/footer-comments?cursor=x' } }))
      .mockResolvedValueOnce(res(200, { results: [comment('3', 'other', 'b'), comment('4', '9', 'c')], _links: {} }))
    const list = await readDiagramComments(PAGE, '9')
    expect(list.map(c => [c.id, c.text, c.nonce])).toEqual([['1', 'text 1', 'a'], ['4', 'text 4', 'c']])
    expect(request.mock.calls.map(c => c[0])).toEqual([
      '/wiki/api/v2/pages/123/footer-comments?body-format=atlas_doc_format&sort=-created-date&limit=100',
      '/wiki/api/v2/pages/123/footer-comments?cursor=x',
    ])
  })
})

describe('readUsers', () => {
  it('asks once for each distinct account and makes no request for none', async () => {
    expect((await readUsers([])).size).toBe(0)
    expect(request).not.toHaveBeenCalled()
    request.mockResolvedValue(res(200, { results: [{ accountId: 'a', displayName: 'Ada', accountType: 'atlassian' }] }))
    expect((await readUsers(['a', 'a'])).get('a')?.displayName).toBe('Ada')
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/users-bulk', 'POST', { accountIds: ['a'] })
  })
})

describe('postDiagramComment', () => {
  const adf = { version: 1, type: 'doc', content: [] }

  it('posts a page comment with pageId and a blog comment with blogPostId', async () => {
    request.mockResolvedValue(res(200, { id: '1' }))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: false })
    expect(request).toHaveBeenLastCalledWith('/wiki/api/v2/footer-comments', 'POST', {
      pageId: '123', body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    })
    await postDiagramComment(BLOG, '9', 'n1', adf)
    expect(request.mock.lastCall?.[2]).toMatchObject({ blogPostId: '456' })
    expect(request.mock.lastCall?.[2]).not.toHaveProperty('pageId')
  })

  it('reports a 4xx as rejected without reading back', async () => {
    request.mockResolvedValue(res(400))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'rejected', status: 400 })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('after a 5xx, reads back and reports the comment posted when its nonce is there', async () => {
    request
      .mockResolvedValueOnce(res(503))
      .mockResolvedValueOnce(res(200, { results: [comment('1', '9', 'n1')], _links: {} }))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('after a 5xx, reports not_saved when the read-back does not hold the nonce', async () => {
    request
      .mockResolvedValueOnce(res(504))
      .mockResolvedValueOnce(res(200, { results: [comment('1', '9', 'older')], _links: {} }))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'not_saved', status: 504 })
  })

  it('after no answer (the bridge threw), reads back too', async () => {
    request
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(res(200, { results: [comment('1', '9', 'n1')], _links: {} }))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('throws when the read-back fails, so nobody is told to retry', async () => {
    request.mockResolvedValueOnce(res(502)).mockResolvedValueOnce(res(500))
    await expect(postDiagramComment(PAGE, '9', 'n1', adf)).rejects.toThrow('Confluence answered 500')
  })
})
