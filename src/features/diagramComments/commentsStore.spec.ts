import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCommentAdf } from './commentBody'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))
const track = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: track }))

import { createCommentsStore, type CommentsSetup } from './commentsStore'
import { THREAD_STATE_KEY, type ThreadState } from './threadState'

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title'
const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })

const USERS = [
  { accountId: 'creator', displayName: 'Robert Lee', accountType: 'atlassian' },
  { accountId: 'me', displayName: 'Peng Xiao', accountType: 'atlassian' },
  { accountId: 'app', displayName: 'ZenUML Lite', accountType: 'app' },
]

function thread(id: string, diagramId: string, query: string, author = 'creator') {
  return {
    id,
    version: { number: 1, createdAt: `2026-12-10T0${id.length}:00:00.000Z`, authorId: author },
    body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
      text: `question ${id}`,
      mention: null,
      link: { href: `${PAGE_URL}?zenumlDiagram=${diagramId}&zenumlLocal=L1&zn=n${id}${query}`, label: 'On diagram' },
    })) } },
  }
}

/** A fake Confluence: the page's comments, its thread-state property, users. Records writes. */
function confluence(comments: unknown[], state: ThreadState | null = null) {
  let property = state ? { id: 'p1', version: { number: 1 }, value: state } : null
  const writes: any[] = []
  request.mockImplementation(async (url: string, method: string, body?: any) => {
    if (url.includes('/wiki/rest/api/content')) return res(410) // the bridge answers 410 to v1 content routes
    if (url.includes('/footer-comments?')) return res(200, { results: comments, _links: {} })
    if (url.includes('/children?')) return res(200, { results: [], _links: {} })
    if (url.includes('/properties') && method === 'GET') return res(200, { results: property ? [{ ...property, key: THREAD_STATE_KEY }] : [] })
    if (url.includes('/properties')) {
      writes.push({ method, body })
      property = { id: 'p1', version: { number: (property?.version.number ?? 0) + 1 }, value: body.value }
      return res(200)
    }
    if (url.includes('users-bulk')) return res(200, { results: USERS.filter(u => body.accountIds.includes(u.accountId)) })
    if (url === '/wiki/api/v2/footer-comments') {
      writes.push({ method, url, body })
      return res(201)
    }
    throw new Error(`unexpected ${method} ${url}`)
  })
  return {
    writes,
    property: () => property,
    setProperty: (value: ThreadState) => { property = { id: 'p1', version: { number: (property?.version.number ?? 0) + 1 }, value } },
  }
}

const setup = (over: Partial<CommentsSetup> = {}): CommentsSetup => ({
  host: { id: '123', kind: 'page' },
  pageUrl: PAGE_URL,
  localId: 'L1',
  diagramId: '9',
  diagramTitle: 'Checkout',
  diagramVersion: 4,
  creatorAccountId: 'creator',
  macroType: 'sequence',
  me: 'me',
  pins: true,
  permissions: { comment: true, edit: true },
  ...over,
})

beforeEach(() => {
  request.mockReset()
  track.mockReset()
})

describe('loading', () => {
  it('keeps only this diagram\'s threads, and resolved threads leave the diagram', async () => {
    confluence(
      [thread('1', '9', '&px=10&py=10&dv=4'), thread('2', 'other', '&px=1&py=1'), thread('3', '9', '&px=50&py=50&dv=4')],
      { threads: { 3: { resolved: { by: 'creator', at: 't' } } } },
    )
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.view.value.map(t => t.root.id)).toEqual(['1', '3'])
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['1'])
    expect(store.resolved.value.map(t => t.root.id)).toEqual(['3'])
  })

  it('a thread placed on another diagram version is stale; on this version it is not', async () => {
    confluence([thread('1', '9', '&px=10&py=10&dv=3'), thread('22', '9', '&px=10&py=10&dv=4'), thread('333', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.view.value.map(t => [t.root.id, t.stale])).toEqual([['1', true], ['22', false], ['333', false]])
  })

  it('a pin on the other Mermaid layout is stale; a pin on another draw.io page is listed, not drawn', async () => {
    confluence([thread('1', '9', '&px=10&py=10&ml=r'), thread('22', '9', '&px=10&py=10&gp=2')])
    const store = createCommentsStore(setup({ diagramVersion: undefined }))
    await store.load()
    expect(store.view.value.find(t => t.root.id === '1')?.stale).toBe(true)
    expect(store.view.value.find(t => t.root.id === '22')?.elsewhere).toBe(true)
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['1'])
  })

  it('a stale pin says why: another diagram version wins over another Mermaid layout', async () => {
    confluence([
      thread('1', '9', '&px=10&py=10&dv=4&ml=r'),
      thread('22', '9', '&px=10&py=10&dv=3'),
      thread('333', '9', '&px=10&py=10&dv=3&ml=r'),
      thread('4444', '9', '&px=10&py=10&dv=4'),
    ])
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.view.value.map(t => [t.root.id, t.staleReason])).toEqual([
      ['1', 'layout'], ['22', 'version'], ['333', 'version'], ['4444', null],
    ])
  })

  it('a moved pin overrides the position in the link', async () => {
    confluence([thread('1', '9', '&px=10&py=10&dv=3')], { threads: { 1: { pin: { x: 70, y: 30, dv: 4 } } } })
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.view.value[0].pin).toEqual({ x: 70, y: 30, dv: 4 })
    expect(store.view.value[0].stale).toBe(false)
  })

  it('OpenAPI and AsyncAPI: list only, no pins even when a link has a position', async () => {
    confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup({ pins: false, macroType: 'openapi' }))
    await store.load()
    expect(store.pinned.value).toEqual([])
    expect(store.open.value).toHaveLength(1)
  })
})

describe('the automatic mention', () => {
  it('mentions the diagram creator', async () => {
    confluence([])
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.suggestedMention.value?.displayName).toBe('Robert Lee')
  })

  it('does not mention the reader when they created the diagram (self-comment)', async () => {
    confluence([])
    const store = createCommentsStore(setup({ creatorAccountId: 'me' }))
    await store.load()
    expect(store.suggestedMention.value).toBeNull()
  })

  it('does not mention an app account', async () => {
    confluence([])
    const store = createCommentsStore(setup({ creatorAccountId: 'app' }))
    await store.load()
    expect(store.suggestedMention.value).toBeNull()
  })
})

describe('posting a pinned comment', () => {
  it('writes the pin, version and nonce into the back-link and opens the new thread', async () => {
    const fake = confluence([])
    const store = createCommentsStore(setup())
    await store.load()
    store.startPlacing()
    store.placeAt({ x: 25.123, y: 60 })
    expect(store.state.draftPin).toEqual({ x: 25.123, y: 60, dv: 4 })
    await store.postThread('Is this async?', null)
    const posted = fake.writes.find(w => w.url === '/wiki/api/v2/footer-comments')
    const href = JSON.parse(posted.body.body.value).content.at(-1).content[0].marks[0].attrs.href as string
    const params = new URL(href).searchParams
    expect([params.get('zenumlDiagram'), params.get('px'), params.get('py'), params.get('dv')]).toEqual(['9', '25.12', '60', '4'])
    expect(store.state.placing).toBe(false)
    expect(track).toHaveBeenCalledWith('diagram_comment_posted', expect.objectContaining({ comment_kind: 'thread', has_pin: true }))
  })

  it('a list-only type posts without a position', async () => {
    const fake = confluence([])
    const store = createCommentsStore(setup({ pins: false }))
    await store.load()
    await store.postThread('Which version?', null)
    const posted = fake.writes.find(w => w.url === '/wiki/api/v2/footer-comments')
    expect(JSON.parse(posted.body.body.value).content.at(-1).content[0].marks[0].attrs.href).not.toContain('px=')
  })
})

describe('resolve, reopen and move', () => {
  it('the thread\'s own author without page edit permission cannot move its pin or resolve it', async () => {
    confluence([thread('1', '9', '&px=10&py=10', 'me')])
    const store = createCommentsStore(setup({ permissions: { comment: true, edit: false } }))
    await store.load()
    const mine = store.pinned.value[0]
    expect(mine.root.authorId).toBe('me')
    expect([store.canMove(mine), store.canResolve]).toEqual([false, false])
  })

  it('who may: page editors resolve and move; a comment-only reader replies only', () => {
    const editor = createCommentsStore(setup())
    const commenter = createCommentsStore(setup({ permissions: { comment: true, edit: false } }))
    const viewer = createCommentsStore(setup({ permissions: { comment: false, edit: false } }))
    expect([editor.canResolve, editor.canReply]).toEqual([true, true])
    expect([commenter.canResolve, commenter.canReply]).toEqual([false, true])
    expect([viewer.canResolve, viewer.canReply, viewer.canComment]).toEqual([false, false, false])
  })

  it('resolving keeps entries of the page\'s other diagrams, and drops entries of deleted comments', async () => {
    const fake = confluence(
      [thread('1', '9', '&px=10&py=10'), thread('2', 'other', '&px=1&py=1')],
      { threads: { 2: { resolved: { by: 'x', at: 't' } }, gone: { resolved: { by: 'x', at: 't' } } } },
    )
    const store = createCommentsStore(setup())
    await store.load()
    await store.resolve('1')
    expect(Object.keys(fake.property()!.value.threads).sort()).toEqual(['1', '2'])
    expect(store.pinned.value).toEqual([])
    expect(track).toHaveBeenCalledWith('diagram_comment_state_changed', expect.objectContaining({ state_change: 'resolved' }))
  })

  it('keeps the entry of a thread posted and resolved after this reader loaded the page', async () => {
    const comments = [thread('1', '9', '&px=10&py=10')]
    const fake = confluence(comments)
    const store = createCommentsStore(setup())
    await store.load()
    // Another reader (or another macro on the page) posts thread 7 and resolves it.
    comments.push(thread('7', 'other', '&px=1&py=1'))
    fake.setProperty({ threads: { 7: { resolved: { by: 'x', at: 't' } } } })
    await store.resolve('1')
    expect(Object.keys(fake.property()!.value.threads).sort()).toEqual(['1', '7'])
  })

  it('reopen puts the pin back', async () => {
    confluence([thread('1', '9', '&px=10&py=10')], { threads: { 1: { resolved: { by: 'x', at: 't' } } } })
    const store = createCommentsStore(setup())
    await store.load()
    await store.reopen('1')
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['1'])
  })

  it('Move pin: the next placement moves the selected thread\'s pin', async () => {
    const fake = confluence([thread('1', '9', '&px=10&py=10&dv=3')])
    const store = createCommentsStore(setup())
    await store.load()
    store.select('1')
    store.state.moving = true
    store.placeAt({ x: 40, y: 45 })
    await vi.waitFor(() => expect(fake.property()?.value.threads['1']?.pin).toEqual({ x: 40, y: 45, dv: 4 }))
    expect(store.view.value[0].stale).toBe(false)
  })

  it('a failed write keeps the thread and says so', async () => {
    confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup())
    await store.load()
    request.mockImplementation(async (_url: string, method: string) => (method === 'GET' ? res(200, { results: [] }) : res(403)))
    await store.resolve('1')
    expect(store.state.notice?.text).toContain("Couldn't save")
    expect(store.pinned.value).toHaveLength(1)
  })
})

describe('thread_opened is counted once per reader action', () => {
  it('a pin click counts; the modal showing that same thread again does not', async () => {
    confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup())
    await store.load()
    track.mockClear()
    store.select('1')
    store.select('1', { counted: true })
    expect(track.mock.calls.filter(c => c[0] === 'diagram_comment_thread_opened')).toHaveLength(1)
  })
})

describe('Copy link', () => {
  it('is the thread\'s own back-link: page url plus the diagram, macro, nonce and pin', async () => {
    confluence([thread('1', '9', '&px=10&py=20&dv=4')])
    const store = createCommentsStore(setup())
    await store.load()
    const params = new URL(store.threadLink(store.view.value[0])).searchParams
    expect(Object.fromEntries(params)).toEqual({ zenumlDiagram: '9', zenumlLocal: 'L1', zn: 'n1', px: '10', py: '20', dv: '4' })
  })
})

describe('element pins (item 279)', () => {
  const ANCHOR = '&ek=zs&ea=key1&eo=20,50'

  it('posts the element anchor with the position and version', async () => {
    const fake = confluence([])
    const store = createCommentsStore(setup())
    await store.load()
    store.startPlacing()
    store.placeAt({ x: 25, y: 60, anchor: { kind: 'zs', key: 'key1', ox: 20, oy: 50 } })
    await store.postThread('On this message', null)
    const posted = fake.writes.find(w => w.url === '/wiki/api/v2/footer-comments')
    const href = JSON.parse(posted.body.body.value).content.at(-1).content[0].marks[0].attrs.href as string
    const params = new URL(href).searchParams
    expect([params.get('px'), params.get('py'), params.get('dv'), params.get('ek'), params.get('ea'), params.get('eo')]).toEqual(['25', '60', '4', 'zs', 'key1', '20,50'])
    expect(track).toHaveBeenCalledWith('diagram_comment_posted', expect.objectContaining({ has_pin: true, has_element_anchor: true }))
  })

  it.each([
    ['same version: drawn at its stored position, nothing to look up', '&px=10&py=20&dv=4', undefined, { at: { x: 10, y: 20 }, follow: false, staleReason: null }],
    ['newer version, element found: drawn on it, solid', '&px=10&py=20&dv=3', { x: 30, y: 40, certain: true }, { at: { x: 30, y: 40 }, follow: true, staleReason: null }],
    ['newer version, element changed or gone: amber at the stored position', '&px=10&py=20&dv=3', null, { at: { x: 10, y: 20 }, follow: true, staleReason: 'element' }],
    ['newer version, not looked up yet: amber at the stored position', '&px=10&py=20&dv=3', undefined, { at: { x: 10, y: 20 }, follow: true, staleReason: 'element' }],
    ['newer version, identical twins: amber on the first match', '&px=10&py=20&dv=3', { x: 30, y: 40, certain: false }, { at: { x: 30, y: 40 }, follow: true, staleReason: 'twin' }],
  ])('%s', async (_name, query, located, expected) => {
    confluence([thread('1', '9', `${query}${ANCHOR}`)])
    const store = createCommentsStore(setup())
    await store.load()
    if (located !== undefined) store.state.located['1'] = located
    const view = store.view.value[0]
    expect({ at: view.at, follow: view.follow, staleReason: view.staleReason }).toEqual(expected)
    expect(view.stale).toBe(expected.staleReason !== null)
    // The stored pin is unchanged: Copy link keeps the stored fallback.
    expect(view.pin).toMatchObject({ x: 10, y: 20, anchor: { kind: 'zs', key: 'key1' } })
  })

  it('a position pin on a newer version is amber as before, whatever was looked up', async () => {
    confluence([thread('1', '9', '&px=10&py=20&dv=3')])
    const store = createCommentsStore(setup())
    await store.load()
    store.state.located['1'] = { x: 30, y: 40, certain: true }
    expect(store.view.value[0]).toMatchObject({ at: { x: 10, y: 20 }, follow: false, staleReason: 'version' })
  })

  it('moving an element pin to empty space clears its anchor; onto an element replaces it', async () => {
    const fake = confluence([thread('1', '9', `&px=10&py=10&dv=3${ANCHOR}`)])
    const store = createCommentsStore(setup())
    await store.load()
    store.select('1')
    store.state.moving = true
    store.placeAt({ x: 40, y: 45 })
    await vi.waitFor(() => expect(fake.property()?.value.threads['1']?.pin).toEqual({ x: 40, y: 45, dv: 4 }))
    store.state.moving = true
    store.placeAt({ x: 50, y: 55, anchor: { kind: 'zp', key: 'B', ox: 50, oy: 50 } })
    await vi.waitFor(() => expect(fake.property()?.value.threads['1']?.pin).toEqual({ x: 50, y: 55, dv: 4, anchor: { kind: 'zp', key: 'B', ox: 50, oy: 50 } }))
  })
})
