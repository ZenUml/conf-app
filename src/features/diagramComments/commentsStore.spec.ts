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
function confluence(comments: any[], state: ThreadState | null = null, replies: Record<string, unknown[]> = {}) {
  let property = state ? { id: 'p1', version: { number: 1 }, value: state } : null
  const writes: any[] = []
  request.mockImplementation(async (url: string, method: string, body?: any) => {
    if (url.includes('/wiki/rest/api/content')) return res(410) // the bridge answers 410 to v1 content routes
    if (url.includes('/footer-comments?')) return res(200, { results: comments, _links: {} })
    const child = /footer-comments\/([^/]+)\/children\?/.exec(url)
    if (child) return res(200, { results: replies[child[1]] ?? [], _links: {} })
    const one = /^\/wiki\/api\/v2\/footer-comments\/([^/?]+)$/.exec(url)
    if (one && method === 'PUT') {
      writes.push({ method, url, body })
      const c = comments.find(x => x.id === one[1])
      Object.assign(c, body.resolved
        ? { resolutionStatus: 'resolved', resolutionLastModifierId: 'me', resolutionLastModifiedAt: '2026-12-10T09:00:00.000Z' }
        : { resolutionStatus: 'reopened', resolutionLastModifierId: 'me', resolutionLastModifiedAt: '2026-12-10T09:01:00.000Z' })
      return res(200)
    }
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
    confluence([
      thread('1', '9', '&px=10&py=10&dv=4'),
      thread('2', 'other', '&px=1&py=1'),
      { ...thread('3', '9', '&px=50&py=50&dv=4'), resolutionStatus: 'resolved', resolutionLastModifierId: 'creator', resolutionLastModifiedAt: 't' },
    ])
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

const resolvedIn = (id: string, diagramId: string, query: string) =>
  ({ ...thread(id, diagramId, query), resolutionStatus: 'resolved', resolutionLastModifierId: 'creator', resolutionLastModifiedAt: '2026-12-10T05:00:00.000Z' })
const reply = (id: string, text: string) => ({
  id,
  version: { number: 1, createdAt: `2026-12-10T08:${id.padStart(2, '0')}:00.000Z`, authorId: 'creator' },
  body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }) } },
})

describe('resolve, reopen and move (F10: Confluence\'s own resolve is the only resolved state)', () => {
  it('who may: anyone who can comment resolves and reopens, as in Confluence; only page editors move a pin', async () => {
    confluence([thread('1', '9', '&px=10&py=10', 'me')])
    const editor = createCommentsStore(setup())
    const commenter = createCommentsStore(setup({ permissions: { comment: true, edit: false } }))
    const viewer = createCommentsStore(setup({ permissions: { comment: false, edit: false } }))
    await commenter.load()
    const mine = commenter.pinned.value[0]
    expect([editor.canResolve, editor.canReply]).toEqual([true, true])
    expect([commenter.canResolve, commenter.canReply, commenter.canMove(mine)]).toEqual([true, true, false])
    expect([viewer.canResolve, viewer.canReply, viewer.canComment]).toEqual([false, false, false])
  })

  it('a thread resolved in Confluence leaves the diagram and says who resolved it and when', async () => {
    confluence([resolvedIn('1', '9', '&px=10&py=10'), thread('2', '9', '&px=20&py=20')])
    const store = createCommentsStore(setup())
    await store.load()
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['2'])
    expect(store.resolved.value[0].resolution).toEqual({ by: 'creator', at: '2026-12-10T05:00:00.000Z' })
  })

  it('Resolve resolves the Confluence comment and writes nothing to the page property; Reopen puts the pin back', async () => {
    const fake = confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup({ permissions: { comment: true, edit: false } }))
    await store.load()
    await store.resolve('1')
    expect(fake.writes).toEqual([{ method: 'PUT', url: '/wiki/api/v2/footer-comments/1', body: { resolved: true } }])
    expect(fake.property()).toBeNull()
    expect(store.pinned.value).toEqual([])
    expect(track).toHaveBeenCalledWith('diagram_comment_state_changed', expect.objectContaining({ state_change: 'resolved' }))
    await store.reopen('1')
    expect(fake.writes[1]).toEqual({ method: 'PUT', url: '/wiki/api/v2/footer-comments/1', body: { resolved: false } })
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['1'])
  })

  it('F11: replies posted since the card opened are shown first, and Resolve waits for the next click', async () => {
    const replies: Record<string, unknown[]> = { 1: [reply('1', 'first')] }
    const fake = confluence([thread('1', '9', '&px=10&py=10')], null, replies)
    const store = createCommentsStore(setup())
    await store.load()
    store.select('1')
    replies['1'].push(reply('2', 'posted meanwhile'))
    await store.resolve('1')
    expect(fake.writes).toEqual([])
    expect(store.selected.value?.replies.map(r => r.text)).toEqual(['first', 'posted meanwhile'])
    expect(store.state.notice?.text).toMatch(/new repl/i)
    await store.resolve('1')
    expect(fake.writes).toHaveLength(1)
    expect(store.pinned.value).toEqual([])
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

  it('Resolve after Move keeps the moved pin, and the property holds only the pin', async () => {
    const fake = confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup())
    await store.load()
    await store.movePin('1', { x: 40, y: 45 })
    await store.resolve('1')
    expect(fake.property()?.value.threads['1']).toEqual({ pin: { x: 40, y: 45 } })
    await store.reopen('1')
    expect(store.pinned.value[0].pin).toEqual({ x: 40, y: 45 })
  })

  it('moving keeps entries of the page\'s other diagrams, and drops entries of deleted comments', async () => {
    const fake = confluence(
      [thread('1', '9', '&px=10&py=10'), thread('2', 'other', '&px=1&py=1')],
      { threads: { 2: { pin: { x: 5, y: 5 } }, gone: { pin: { x: 6, y: 6 } } } },
    )
    const store = createCommentsStore(setup())
    await store.load()
    await store.movePin('1', { x: 40, y: 45 })
    expect(Object.keys(fake.property()!.value.threads).sort()).toEqual(['1', '2'])
  })

  it('a refused resolve keeps the thread and says so', async () => {
    confluence([thread('1', '9', '&px=10&py=10')])
    const store = createCommentsStore(setup())
    await store.load()
    const inner = request.getMockImplementation()!
    request.mockImplementation(async (url: string, method: string, body?: any) => (method === 'PUT' ? res(403) : inner(url, method, body)))
    await store.resolve('1')
    expect(store.state.notice?.text).toContain("Couldn't save")
    expect(store.pinned.value).toHaveLength(1)
    expect(track).toHaveBeenCalledWith('diagram_comment_state_change_failed', expect.objectContaining({ state_change: 'resolved', http_status: 403 }))
  })
})

describe('replying', () => {
  it('after a 5xx, an identical reply the reader had already loaded is not taken as the new one', async () => {
    const fake = confluence([thread('1', '9', '&px=10&py=10')])
    const inner = request.getMockImplementation()!
    const old = { id: '5', version: { number: 1, createdAt: '2026-12-10T09:00:00.000Z', authorId: 'me' }, body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({ text: 'thanks', mention: null, link: null })) } } }
    request.mockImplementation(async (url: string, method: string, body?: any) => {
      if (url.includes('/children?')) return res(200, { results: [old], _links: {} })
      if (url === '/wiki/api/v2/footer-comments') return res(502)
      return inner(url, method, body)
    })
    const store = createCommentsStore(setup())
    await store.load()
    expect(await store.reply('1', 'thanks')).toBe(false)
    expect(store.state.notice?.text).toContain('not posted')
    expect(fake.writes).toHaveLength(0)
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

  it('a hand-written link without a nonce copies without one (never the comment id)', async () => {
    const raw = thread('1', '9', '&px=10&py=20')
    raw.body.atlas_doc_format.value = raw.body.atlas_doc_format.value.replace('&zn=n1', '')
    confluence([raw])
    const store = createCommentsStore(setup())
    await store.load()
    expect(new URL(store.threadLink(store.view.value[0])).searchParams.has('zn')).toBe(false)
  })
})

// F22: a list row uses the back-link's path, so a pin on another draw.io page
// switches the viewer to that page and opens the thread at its pin.
describe('reveal (list row, F22)', () => {
  it('a row for a pin on draw.io page 2 asks the viewer for page 2, then opens the thread at its pin', async () => {
    const { viewerView } = await import('./viewerView')
    viewerView.graphPage = 0
    viewerView.requestedGraphPage = null
    confluence([thread('1', '9', '&px=10&py=10&dv=4&gp=1')])
    const { reactive } = await import('vue')
    const s = reactive(setup({ macroType: 'graph', graphPage: 0 }))
    const store = createCommentsStore(s)
    await store.load()
    store.state.listOpen = true
    expect(store.view.value[0].elsewhere).toBe(true)
    const done = store.reveal('1')
    expect(viewerView.requestedGraphPage).toBe(1)
    // The draw.io viewer shows page 2; followViewerView copies it into the setup.
    s.graphPage = 1
    viewerView.graphPage = 1
    await done
    expect(store.state.selectedId).toBe('1')
    expect(store.view.value[0].elsewhere).toBe(false)
    viewerView.graphPage = 0
    viewerView.requestedGraphPage = null
  })
})

// F26 (owner, 2026-12-11; Figma 07.08 panel H): a reader who can view the page
// but not comment reads the pins and threads; every write is closed to them.
describe('read-only reader (no comment permission)', () => {
  it('can read and open threads, cannot comment, reply, resolve or move (even as a page editor)', async () => {
    confluence([thread('1', '9', '&px=10&py=10&dv=4')])
    const store = createCommentsStore(setup({ permissions: { comment: false, edit: true } }))
    await store.load()
    expect(store.pinned.value.map(t => t.root.id)).toEqual(['1'])
    expect(store.canComment).toBe(false)
    expect(store.canReply).toBe(false)
    expect(store.canResolve).toBe(false)
    expect(store.canMove(store.view.value[0])).toBe(false)
    store.select('1')
    expect(store.state.selectedId).toBe('1')
    expect(track).toHaveBeenCalledWith('diagram_comment_thread_opened', expect.anything())
  })

  it('no way into comment mode, and every write is a no-op that sends nothing', async () => {
    const fake = confluence([thread('1', '9', '&px=10&py=10&dv=4')])
    const store = createCommentsStore(setup({ permissions: { comment: false, edit: true } }))
    await store.load()
    store.startPlacing()
    expect(store.state.placing).toBe(false)
    store.togglePlacing()
    expect(store.state.placing).toBe(false)
    store.placeAt({ x: 5, y: 5 })
    expect(store.state.draftPin).toBeNull()
    store.state.selectedId = '1'
    store.state.moving = true
    store.placeAt({ x: 5, y: 5 })
    expect(await store.postThread('hi', null)).toBe(false)
    expect(await store.reply('1', 'hi')).toBe(false)
    await store.resolve('1')
    await store.reopen('1')
    await store.movePin('1', { x: 1, y: 1 })
    await Promise.resolve()
    expect(fake.writes).toEqual([])
    expect(request.mock.calls.filter(c => c[1] !== 'GET' && !String(c[0]).includes('users-bulk'))).toEqual([])
  })

  it('a setup without permissions (an old modal context) is read-only, never writable', () => {
    const { permissions: _drop, ...rest } = setup()
    const store = createCommentsStore(rest as CommentsSetup)
    expect(store.canComment).toBe(false)
    expect(store.canReply).toBe(false)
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
    ['newer version, not looked up yet: nothing is claimed about the element', '&px=10&py=20&dv=3', undefined, { at: { x: 10, y: 20 }, follow: true, staleReason: null }],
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
