import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCommentAdf } from './commentBody'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))

import { commentHostOf, postDiagramComment, postReply, readPageThreads, readPermissions, readUsers } from './confluenceComments'

const PAGE = { id: '123', kind: 'page' } as const
const BLOG = { id: '456', kind: 'blogpost' } as const
const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title'

const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })
// Confluence v1 child-comment shape (checked on full-stg 2026-12-10).
const v1 = (id: string, adf: unknown, extra: Record<string, unknown> = {}, created = '2026-12-10T01:00:00.000Z') => ({
  id,
  ancestors: [],
  extensions: { location: 'footer' },
  history: { createdDate: created, createdBy: { accountId: `author-${id}` } },
  version: { when: created, by: { accountId: `editor-${id}` } },
  body: { atlas_doc_format: { value: JSON.stringify(adf) } },
  ...extra,
})
const comment = (id: string, diagramId: string, nonce: string, query = '', created?: string) => v1(id, buildCommentAdf({
  text: `text ${id}`,
  mention: null,
  link: { href: `${PAGE_URL}?zenumlDiagram=${diagramId}&zenumlLocal=L1&zn=${nonce}${query}`, label: 'Diagram' },
}), {}, created)
const textAdf = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const plain = (id: string) => v1(id, textAdf('hi'))
const reply = (id: string, rootId: string, text: string, created = '2026-12-10T02:00:00.000Z', author?: string) =>
  v1(id, textAdf(text), {
    ancestors: [{ id: rootId }],
    ...(author ? { history: { createdDate: created, createdBy: { accountId: author } } } : {}),
  }, created)
const page = (results: unknown[], next?: string) => res(200, { results, _links: next ? { next } : {} })

beforeEach(() => { request.mockReset() })

describe('commentHostOf', () => {
  it('is the page or blog post that holds the macro', () => {
    expect(commentHostOf({ extension: { content: { id: 123, type: 'page' } } })).toEqual({ id: '123', kind: 'page' })
    expect(commentHostOf({ extension: { content: { id: '456', type: 'blogpost' } } })).toEqual({ id: '456', kind: 'blogpost' })
  })
})

describe('readPermissions', () => {
  it('reads comment and edit rights from one operations call', async () => {
    request.mockResolvedValue(res(200, { operations: [
      { operation: 'read', targetType: 'page' },
      { operation: 'create', targetType: 'comment' },
      { operation: 'update', targetType: 'page' },
    ] }))
    expect(await readPermissions(PAGE)).toEqual({ comment: true, edit: true })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/pages/123/operations', 'GET', undefined)
  })

  it('a comment-only reader cannot edit; a view-only reader can do neither', async () => {
    request.mockResolvedValueOnce(res(200, { operations: [{ operation: 'create', targetType: 'comment' }] }))
    expect(await readPermissions(PAGE)).toEqual({ comment: true, edit: false })
    request.mockResolvedValueOnce(res(200, { operations: [{ operation: 'read', targetType: 'page' }] }))
    expect(await readPermissions(PAGE)).toEqual({ comment: false, edit: false })
  })

  it('reads a blog post\'s own update right', async () => {
    request.mockResolvedValue(res(200, { operations: [{ operation: 'update', targetType: 'blogpost' }, { operation: 'update', targetType: 'page' }] }))
    expect((await readPermissions(BLOG)).edit).toBe(true)
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/blogposts/456/operations', 'GET', undefined)
  })

  it('throws when Confluence refuses the lookup', async () => {
    request.mockResolvedValue(res(500))
    await expect(readPermissions(PAGE)).rejects.toThrow('Confluence answered 500')
  })
})

describe('readPageThreads', () => {
  it('groups replies under their thread and skips comments without a diagram link', async () => {
    request.mockResolvedValueOnce(page([
      comment('1', '9', 'a', '&px=10&py=20&dv=3'),
      plain('2'),
      reply('3', '1', 'first reply'),
      reply('4', '2', 'reply to a plain comment'),
      v1('5', textAdf('inline'), { extensions: { location: 'inline' } }),
      comment('6', 'other', 'b'),
    ]))
    const threads = await readPageThreads(PAGE)
    expect(threads.map(t => [t.root.id, t.root.diagramId, t.replies.map(r => r.text)])).toEqual([
      ['1', '9', ['first reply']],
      ['6', 'other', []],
    ])
    expect(threads[0].root.pin).toEqual({ x: 10, y: 20, dv: 3 })
    expect(threads[0].root.authorId).toBe('author-1')
    expect(request.mock.calls[0][0]).toBe(
      '/wiki/rest/api/content/123/child/comment?depth=all&limit=100&expand=body.atlas_doc_format,version,ancestors,history,extensions.location',
    )
  })

  it('a reply to a reply belongs to the top-level thread', async () => {
    request.mockResolvedValueOnce(page([comment('1', '9', 'a'), v1('7', textAdf('nested'), { ancestors: [{ id: '1' }, { id: '3' }] })]))
    expect((await readPageThreads(PAGE))[0].replies.map(r => r.id)).toEqual(['7'])
  })

  it('pages with more than 100 comments: follows every next link, so every pin shows', async () => {
    const first = Array.from({ length: 100 }, (_, i) => comment(`a${i}`, '9', `n${i}`, '&px=1&py=1'))
    request
      .mockResolvedValueOnce(page(first, '/rest/api/content/123/child/comment?next=true&limit=100&start=100'))
      .mockResolvedValueOnce(page([comment('b1', '9', 'last', '&px=50&py=50'), reply('b2', 'a0', 'late reply')]))
    const threads = await readPageThreads(PAGE)
    expect(threads).toHaveLength(101)
    expect(threads.find(t => t.root.id === 'b1')?.root.pin).toEqual({ x: 50, y: 50 })
    expect(threads.find(t => t.root.id === 'a0')?.replies.map(r => r.text)).toEqual(['late reply'])
    expect(request.mock.calls[1][0]).toBe('/wiki/rest/api/content/123/child/comment?next=true&limit=100&start=100')
  })

  it('orders threads and replies oldest first', async () => {
    request.mockResolvedValueOnce(page([
      comment('2', '9', 'b', '', '2026-12-10T05:00:00.000Z'),
      comment('1', '9', 'a', '', '2026-12-10T01:00:00.000Z'),
      reply('4', '1', 'later', '2026-12-10T09:00:00.000Z'),
      reply('3', '1', 'earlier', '2026-12-10T08:00:00.000Z'),
    ]))
    const threads = await readPageThreads(PAGE)
    expect(threads.map(t => t.root.id)).toEqual(['1', '2'])
    expect(threads[0].replies.map(r => r.text)).toEqual(['earlier', 'later'])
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
      .mockResolvedValueOnce(page([comment('1', '9', 'n1')]))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('after a 5xx, reports not_saved when the read-back does not hold the nonce', async () => {
    request
      .mockResolvedValueOnce(res(504))
      .mockResolvedValueOnce(page([comment('1', '9', 'older')]))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'not_saved', status: 504 })
  })

  it('after no answer (the bridge threw), reads back too', async () => {
    request
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(page([comment('1', '9', 'n1')]))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('throws when the read-back fails, so nobody is told to retry', async () => {
    request.mockResolvedValueOnce(res(502)).mockResolvedValueOnce(res(500))
    await expect(postDiagramComment(PAGE, '9', 'n1', adf)).rejects.toThrow('Confluence answered 500')
  })
})

describe('postReply', () => {
  const adf = textAdf('thanks')
  const since = '2026-12-10T01:30:00.000Z'

  it('posts a Confluence reply under the thread\'s comment', async () => {
    request.mockResolvedValue(res(201, { id: '9' }))
    expect(await postReply(PAGE, '1', 'me', 'thanks', adf, since)).toEqual({ kind: 'posted', readBack: false })
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/footer-comments', 'POST', {
      parentCommentId: '1', body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    })
  })

  it('after a 5xx, finds the reply by author and text among newer replies', async () => {
    request
      .mockResolvedValueOnce(res(502))
      .mockResolvedValueOnce(page([comment('1', '9', 'a'), reply('5', '1', 'thanks', '2026-12-10T02:00:00.000Z', 'me')]))
    expect(await postReply(PAGE, '1', 'me', 'thanks', adf, since)).toEqual({ kind: 'posted', readBack: true })
  })

  it('after a 5xx, an older identical reply does not count', async () => {
    request
      .mockResolvedValueOnce(res(502))
      .mockResolvedValueOnce(page([comment('1', '9', 'a'), reply('5', '1', 'thanks', '2026-12-10T01:00:00.000Z', 'me')]))
    expect(await postReply(PAGE, '1', 'me', 'thanks', adf, since)).toEqual({ kind: 'not_saved', status: 502 })
  })

  it('reports a 4xx as rejected', async () => {
    request.mockResolvedValue(res(403))
    expect(await postReply(PAGE, '1', 'me', 'thanks', adf, since)).toEqual({ kind: 'rejected', status: 403 })
  })
})
