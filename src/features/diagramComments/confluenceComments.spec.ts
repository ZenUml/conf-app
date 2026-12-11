import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCommentAdf, buildReplyAdf } from './commentBody'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))

import { commentHostOf, postDiagramComment, postReply, readPageThreads, readPermissions, readUsers, setResolved } from './confluenceComments'

const PAGE = { id: '123', kind: 'page' } as const
const BLOG = { id: '456', kind: 'blogpost' } as const
const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title'

const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })
// Confluence v2 footer-comment shape. Only v2 routes: through the Forge
// bridge, v1 /wiki/rest/api/content/* answers 410 Gone (checked on whimet6,
// 2026-12-10; a direct REST call to the same URL answers 200).
const v2 = (id: string, adf: unknown, created = '2026-12-10T01:00:00.000Z', author = `author-${id}`) => ({
  id,
  status: 'current',
  version: { number: 1, createdAt: created, authorId: author },
  body: { atlas_doc_format: { representation: 'atlas_doc_format', value: JSON.stringify(adf) } },
})
const comment = (id: string, diagramId: string, nonce: string, query = '', created?: string) => v2(id, buildCommentAdf({
  text: `text ${id}`,
  mention: null,
  link: { href: `${PAGE_URL}?zenumlDiagram=${diagramId}&zenumlLocal=L1&zn=${nonce}${query}`, label: 'Diagram' },
}), created)
const textAdf = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const plain = (id: string) => v2(id, textAdf('hi'))
const reply = (id: string, text: string, created = '2026-12-10T02:00:00.000Z', author?: string) => v2(id, textAdf(text), created, author)
const page = (results: unknown[], next?: string) => res(200, { results, _links: next ? { next } : {} })
const ROOTS = '/wiki/api/v2/pages/123/footer-comments?body-format=atlas_doc_format&limit=100'
const CHILDREN = (id: string) => `/wiki/api/v2/footer-comments/${id}/children?body-format=atlas_doc_format&limit=100`

/** A fake Confluence that answers by URL: the page's top-level comments and each comment's replies. */
function serve(roots: unknown[], children: Record<string, unknown[]> = {}) {
  request.mockImplementation(async (url: string) => {
    if (url.startsWith('/wiki/rest/api/content')) return res(410)
    if (url === ROOTS) return page(roots)
    const child = /^\/wiki\/api\/v2\/footer-comments\/([^/]+)\/children/.exec(url)
    if (child) return page(children[child[1]] ?? [])
    throw new Error(`unexpected ${url}`)
  })
}

beforeEach(() => { request.mockReset() })

describe('commentHostOf', () => {
  it('is the page or blog post that holds the macro', () => {
    expect(commentHostOf({ extension: { content: { id: 123, type: 'page' } } })).toEqual({ id: '123', kind: 'page' })
    expect(commentHostOf({ extension: { content: { id: '456', type: 'blogpost' } } })).toEqual({ id: '456', kind: 'blogpost' })
  })

  it('is null when the macro has no host content id (nothing to comment on)', () => {
    expect(commentHostOf({ extension: {} })).toBeNull()
    expect(commentHostOf({})).toBeNull()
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

  it('counts an operation only on its own target type', async () => {
    request.mockResolvedValue(res(200, { operations: [{ operation: 'create', targetType: 'page' }, { operation: 'update', targetType: 'comment' }] }))
    expect(await readPermissions(PAGE)).toEqual({ comment: false, edit: false })
  })

  it('a blog post edit needs the blog post update, not the page update', async () => {
    request.mockResolvedValue(res(200, { operations: [{ operation: 'update', targetType: 'page' }] }))
    expect((await readPermissions(BLOG)).edit).toBe(false)
  })

  it('throws when Confluence refuses the lookup', async () => {
    request.mockResolvedValue(res(500))
    await expect(readPermissions(PAGE)).rejects.toThrow('Confluence answered 500')
  })
})

describe('readPageThreads', () => {
  it('reads only v2 routes: the bridge answers 410 to v1 content routes', async () => {
    serve([comment('1', '9', 'a')])
    await readPageThreads(PAGE, () => true)
    expect(request.mock.calls.map(c => c[0])).toEqual([ROOTS, CHILDREN('1')])
  })

  it('keeps diagram threads, skips comments without a diagram link, and reads replies only where asked', async () => {
    serve(
      [comment('1', '9', 'a', '&px=10&py=20&dv=3'), plain('2'), comment('6', 'other', 'b')],
      { 1: [reply('3', 'first reply')], 6: [reply('7', 'not asked for')] },
    )
    const threads = await readPageThreads(PAGE, root => root.diagramId === '9')
    expect(threads.map(t => [t.root.id, t.root.diagramId, t.replies.map(r => r.text)])).toEqual([
      ['1', '9', ['first reply']],
      ['6', 'other', []],
    ])
    expect(threads[0].root.pin).toEqual({ x: 10, y: 20, dv: 3 })
    expect(threads[0].root.authorId).toBe('author-1')
    expect(request.mock.calls.map(c => c[0])).not.toContain(CHILDREN('6'))
  })

  it('without a reply filter, reads no replies (one call per 100 comments)', async () => {
    serve([comment('1', '9', 'a')], { 1: [reply('3', 'x')] })
    expect((await readPageThreads(PAGE))[0].replies).toEqual([])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('skips one comment with a malformed body and keeps the other threads', async () => {
    const broken = { ...comment('2', '9', 'b'), body: { atlas_doc_format: { representation: 'atlas_doc_format', value: '{not json' } } }
    serve([comment('1', '9', 'a'), broken, comment('3', '9', 'c')], { 1: [{ ...reply('5', 'ok'), body: { atlas_doc_format: { value: '{' } } }, reply('6', 'fine')] })
    const threads = await readPageThreads(PAGE, () => true)
    expect(threads.map(t => t.root.id)).toEqual(['1', '3'])
    expect(threads[0].replies.map(r => r.id)).toEqual(['6'])
  })

  it('pages with more than 100 comments: follows every next link, so every pin shows', async () => {
    const first = Array.from({ length: 100 }, (_, i) => comment(`a${i}`, '9', `n${i}`, '&px=1&py=1'))
    const NEXT = '/wiki/api/v2/pages/123/footer-comments?body-format=atlas_doc_format&limit=100&cursor=c2'
    request.mockImplementation(async (url: string) => {
      if (url === ROOTS) return page(first, NEXT)
      if (url === NEXT) return page([comment('b1', '9', 'last', '&px=50&py=50')])
      if (url === CHILDREN('a0')) return page([reply('r1', 'late reply')], `${CHILDREN('a0')}&cursor=r2`)
      if (url === `${CHILDREN('a0')}&cursor=r2`) return page([reply('r2', 'later reply', '2026-12-10T03:00:00.000Z')])
      if (url.includes('/children')) return page([])
      throw new Error(`unexpected ${url}`)
    })
    const threads = await readPageThreads(PAGE, () => true)
    expect(threads).toHaveLength(101)
    expect(threads.find(t => t.root.id === 'b1')?.root.pin).toEqual({ x: 50, y: 50 })
    expect(threads.find(t => t.root.id === 'a0')?.replies.map(r => r.text)).toEqual(['late reply', 'later reply'])
  })

  it('orders threads and replies oldest first', async () => {
    serve(
      [comment('2', '9', 'b', '', '2026-12-10T05:00:00.000Z'), comment('1', '9', 'a', '', '2026-12-10T01:00:00.000Z')],
      { 1: [reply('4', 'later', '2026-12-10T09:00:00.000Z'), reply('3', 'earlier', '2026-12-10T08:00:00.000Z')] },
    )
    const threads = await readPageThreads(PAGE, () => true)
    expect(threads.map(t => t.root.id)).toEqual(['1', '2'])
    expect(threads[0].replies.map(r => r.text)).toEqual(['earlier', 'later'])
  })
})

describe('Confluence\'s own resolve (F10: one resolved state)', () => {
  it('reads each thread\'s resolve state, who changed it and when, from the comment list', async () => {
    const resolved = { ...comment('c1', '9', 'n1'), resolutionStatus: 'resolved', resolutionLastModifierId: 'u7', resolutionLastModifiedAt: '2026-12-10T05:00:00.000Z' }
    const reopened = { ...comment('c2', '9', 'n2'), resolutionStatus: 'reopened', resolutionLastModifierId: 'u8', resolutionLastModifiedAt: '2026-12-10T06:00:00.000Z' }
    const open = { ...comment('c3', '9', 'n3'), resolutionStatus: 'open' }
    serve([resolved, reopened, open])
    const threads = await readPageThreads(PAGE)
    expect(threads.map(t => t.resolved)).toEqual([{ by: 'u7', at: '2026-12-10T05:00:00.000Z' }, null, null])
  })

  it('resolves and reopens with Confluence\'s footer-comment update, as the reader', async () => {
    request.mockResolvedValue(res(200, {}))
    await setResolved('c1', true)
    await setResolved('c1', false)
    expect(request.mock.calls).toEqual([
      ['/wiki/api/v2/footer-comments/c1', 'PUT', { resolved: true }],
      ['/wiki/api/v2/footer-comments/c1', 'PUT', { resolved: false }],
    ])
  })

  it('throws the status when Confluence refuses', async () => {
    request.mockResolvedValue(res(403))
    await expect(setResolved('c1', true)).rejects.toMatchObject({ status: 403 })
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
    serve([comment('1', '9', 'n1')])
    request.mockResolvedValueOnce(res(503))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('after a 5xx, reports not_saved when the read-back does not hold the nonce', async () => {
    serve([comment('1', '9', 'older')])
    request.mockResolvedValueOnce(res(504))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'not_saved', status: 504 })
  })

  it('after no answer (the bridge threw), reads back too', async () => {
    serve([comment('1', '9', 'n1')])
    request.mockRejectedValueOnce(new Error('timeout'))
    expect(await postDiagramComment(PAGE, '9', 'n1', adf)).toEqual({ kind: 'posted', readBack: true })
  })

  it('throws when the read-back fails, so nobody is told to retry', async () => {
    request.mockResolvedValueOnce(res(502)).mockResolvedValueOnce(res(500))
    await expect(postDiagramComment(PAGE, '9', 'n1', adf)).rejects.toThrow('Confluence answered 500')
  })
})

describe('postReply', () => {
  const adf = textAdf('thanks')
  const known = new Set<string>()

  it('posts a Confluence reply under the thread\'s comment', async () => {
    request.mockResolvedValue(res(201, { id: '9' }))
    expect(await postReply(PAGE, '1', 'me', adf, known)).toEqual({ kind: 'posted', readBack: false })
    expect(request).toHaveBeenCalledWith('/wiki/api/v2/footer-comments', 'POST', {
      parentCommentId: '1', body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    })
  })

  it('after a 5xx, finds the reply by author and text among newer replies', async () => {
    serve([comment('1', '9', 'a')], { 1: [reply('5', 'thanks', '2026-12-10T02:00:00.000Z', 'me')] })
    request.mockResolvedValueOnce(res(502))
    expect(await postReply(PAGE, '1', 'me', adf, known)).toEqual({ kind: 'posted', readBack: true })
  })

  it('after a 5xx, an identical reply the reader already had loaded does not count', async () => {
    serve([comment('1', '9', 'a')], { 1: [reply('5', 'thanks', '2026-12-10T01:00:00.000Z', 'me')] })
    request.mockResolvedValueOnce(res(502))
    expect(await postReply(PAGE, '1', 'me', adf, new Set(['5']))).toEqual({ kind: 'not_saved', status: 502 })
  })

  it('after a 5xx, finds a reply of several paragraphs (read back as one text per paragraph line)', async () => {
    const text = 'para 1\n\npara 2'
    const multi = buildReplyAdf(text)
    serve([comment('1', '9', 'a')], { 1: [{ ...reply('5', '', '2026-12-10T02:00:00.000Z', 'me'), body: { atlas_doc_format: { value: JSON.stringify(multi) } } }] })
    request.mockResolvedValueOnce(res(502))
    expect(await postReply(PAGE, '1', 'me', multi, known)).toEqual({ kind: 'posted', readBack: true })
  })

  it('does not depend on the reader\'s clock: a reply Confluence dates earlier still counts when it is new', async () => {
    serve([comment('1', '9', 'a')], { 1: [reply('5', 'thanks', '2020-01-01T00:00:00.000Z', 'me')] })
    request.mockResolvedValueOnce(res(502))
    expect(await postReply(PAGE, '1', 'me', adf, known)).toEqual({ kind: 'posted', readBack: true })
  })

  it('reports a 4xx as rejected', async () => {
    request.mockResolvedValue(res(403))
    expect(await postReply(PAGE, '1', 'me', adf, known)).toEqual({ kind: 'rejected', status: 403 })
  })
})
