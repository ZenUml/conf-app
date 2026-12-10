import { beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: request }))

import { nextThreadState, readThreadState, THREAD_STATE_KEY, updateThreadEntry, type ThreadState } from './threadState'

const PAGE = { id: '123', kind: 'page' } as const
const BLOG = { id: '456', kind: 'blogpost' } as const
const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body })
const stored = (version: number, value: ThreadState) => res(200, { results: [{ id: 'p1', key: THREAD_STATE_KEY, version: { number: version }, value }] })
const empty = () => res(200, { results: [] })
const resolve = (by: string) => () => ({ resolved: { by, at: '2026-12-10T00:00:00.000Z' } })

/**
 * A fake property store with versions, shared by several "readers", so a test
 * can interleave their reads and writes the way two browsers would.
 */
function fakeStore(initial: ThreadState | null) {
  let current = initial ? { version: 1, value: initial } : null
  const writes: unknown[] = []
  request.mockImplementation(async (_url: string, method: string, body?: any) => {
    if (method === 'GET') return current ? stored(current.version, current.value) : empty()
    writes.push({ method, body })
    if (method === 'POST') {
      if (current) return res(409)
      current = { version: 1, value: body.value }
      return res(200)
    }
    if (body.version.number !== current!.version + 1) return res(409)
    current = { version: body.version.number, value: body.value }
    return res(200)
  })
  return { get: () => current, writes, set: (value: ThreadState) => { current = { version: current!.version + 1, value } } }
}

beforeEach(() => { request.mockReset() })

describe('readThreadState', () => {
  it('is empty when the page has no property yet', async () => {
    request.mockResolvedValueOnce(empty())
    expect(await readThreadState(PAGE)).toEqual({ threads: {} })
    expect(request).toHaveBeenCalledWith(`/wiki/api/v2/pages/123/properties?key=${THREAD_STATE_KEY}`, 'GET')
  })

  it('reads a blog post property from blogposts', async () => {
    request.mockResolvedValueOnce(stored(3, { threads: { c1: { resolved: { by: 'a', at: 't' } } } }))
    expect((await readThreadState(BLOG)).threads.c1.resolved?.by).toBe('a')
    expect(request.mock.calls[0][0]).toContain('/wiki/api/v2/blogposts/456/properties')
  })

  it('drops entries a pin could not come from, with the back-link\'s rules', async () => {
    request.mockResolvedValue(stored(1, { threads: {
      ok: { pin: { x: 10, y: 90, dv: 3, graphPage: 1, refined: true } },
      off: { pin: { x: 150, y: 10 } },
      neg: { pin: { x: -1, y: 10 } },
      text: { pin: { x: '10', y: 10 } } as any,
      dvNeg: { pin: { x: 10, y: 10, dv: -2 } },
      gpFrac: { pin: { x: 10, y: 10, graphPage: 1.5 } },
      res: { resolved: { by: 'u', at: 't' } },
      junk: 'x' as any,
      badResolved: { resolved: 'yes' } as any,
    } } as ThreadState))
    const state = await readThreadState(PAGE)
    expect(state.threads).toEqual({
      ok: { pin: { x: 10, y: 90, dv: 3, graphPage: 1, refined: true } },
      dvNeg: { pin: { x: 10, y: 10 } },
      gpFrac: { pin: { x: 10, y: 10 } },
      res: { resolved: { by: 'u', at: 't' } },
    })
  })

  it('treats a malformed value as empty', async () => {
    request.mockResolvedValueOnce(res(200, { results: [{ id: 'p1', version: { number: 1 }, value: 'junk' }] }))
    expect(await readThreadState(PAGE)).toEqual({ threads: {} })
  })
})

describe('nextThreadState', () => {
  const current: ThreadState = { threads: { a: { resolved: { by: 'u', at: 't' } }, b: { pin: { x: 1, y: 2 } } } }

  it('changes one entry and keeps the others', () => {
    const next = nextThreadState(current, 'c', resolve('me'), null)
    expect(Object.keys(next.threads).sort()).toEqual(['a', 'b', 'c'])
    expect(current.threads.c).toBeUndefined()
  })

  it('drops entries whose comments no longer exist, when given the complete list', () => {
    const next = nextThreadState(current, 'c', resolve('me'), new Set(['b', 'c']))
    expect(Object.keys(next.threads).sort()).toEqual(['b', 'c'])
  })

  it('removes an entry that has nothing left (reopened, never moved)', () => {
    const next = nextThreadState(current, 'a', e => ({ ...e, resolved: undefined }), null)
    expect(next.threads.a).toBeUndefined()
  })
})

describe('updateThreadEntry', () => {
  it('creates the property on the first write', async () => {
    const store = fakeStore(null)
    await updateThreadEntry(PAGE, 'c1', resolve('me'), null)
    expect(store.get()?.value.threads.c1.resolved?.by).toBe('me')
    expect(store.writes).toEqual([{ method: 'POST', body: expect.objectContaining({ key: THREAD_STATE_KEY }) }])
  })

  it('writes the next version number', async () => {
    const store = fakeStore({ threads: {} })
    await updateThreadEntry(PAGE, 'c1', resolve('me'), null)
    expect(store.get()?.version).toBe(2)
  })

  it('on a version conflict, re-reads and keeps the other reader\'s entry', async () => {
    const store = fakeStore({ threads: {} })
    let raced = false
    const inner = request.getMockImplementation()!
    request.mockImplementation(async (url: string, method: string, body?: any) => {
      // Another reader resolves c2 between our read and our write.
      if (method === 'PUT' && !raced) {
        raced = true
        store.set({ threads: { c2: { resolved: { by: 'other', at: 't' } } } })
      }
      return inner(url, method, body)
    })
    const result = await updateThreadEntry(PAGE, 'c1', resolve('me'), null)
    expect(Object.keys(result.threads).sort()).toEqual(['c1', 'c2'])
    expect(store.get()?.value.threads.c2.resolved?.by).toBe('other')
    expect(store.writes.filter((w: any) => w.method === 'PUT')).toHaveLength(2)
  })

  it('when two readers create the property at once, the loser updates the winner\'s property', async () => {
    const store = fakeStore(null)
    let raced = false
    const inner = request.getMockImplementation()!
    request.mockImplementation(async (url: string, method: string, body?: any) => {
      if (method === 'POST' && !raced) {
        raced = true
        await inner(url, 'POST', { key: THREAD_STATE_KEY, value: { threads: { c2: { resolved: { by: 'other', at: 't' } } } } })
      }
      return inner(url, method, body)
    })
    await updateThreadEntry(PAGE, 'c1', resolve('me'), null)
    expect(Object.keys(store.get()!.value.threads).sort()).toEqual(['c1', 'c2'])
  })

  it('throws on a refusal that is not a conflict', async () => {
    request.mockResolvedValueOnce(empty()).mockResolvedValueOnce(res(403))
    await expect(updateThreadEntry(PAGE, 'c1', resolve('me'), null)).rejects.toThrow('Confluence answered 403')
  })

  it('prunes with comment ids read after the property, so a thread posted meanwhile keeps its entry', async () => {
    const store = fakeStore({ threads: { old: { resolved: { by: 'u', at: 't' } } } })
    const live = new Set(['old', 'c1'])
    let raced = false
    const inner = request.getMockImplementation()!
    request.mockImplementation(async (url: string, method: string, body?: any) => {
      // Another reader posts thread c3 and resolves it between our reads and our write.
      if (method === 'PUT' && !raced) {
        raced = true
        live.add('c3')
        store.set({ threads: { ...store.get()!.value.threads, c3: { resolved: { by: 'other', at: 't' } } } })
      }
      return inner(url, method, body)
    })
    const readLive = vi.fn(async () => new Set(live))
    const result = await updateThreadEntry(PAGE, 'c1', resolve('me'), readLive)
    expect(Object.keys(result.threads).sort()).toEqual(['c1', 'c3', 'old'])
    expect(readLive).toHaveBeenCalledTimes(2)
  })

  it('reads the comment ids after the property, so a thread posted between the two reads is not pruned', async () => {
    const store = fakeStore({ threads: { old: { resolved: { by: 'u', at: 't' } } } })
    const live = new Set(['old', 'c1'])
    let raced = false
    // Another reader posts thread c3 and stores its pin right after our first comment-id read.
    const readLive = vi.fn(async () => {
      const ids = new Set(live)
      if (!raced) {
        raced = true
        live.add('c3')
        store.set({ threads: { ...store.get()!.value.threads, c3: { pin: { x: 10, y: 20 } } } })
      }
      return ids
    })
    const result = await updateThreadEntry(PAGE, 'c1', resolve('me'), readLive)
    expect(Object.keys(result.threads).sort()).toEqual(['c1', 'c3', 'old'])
    expect(Object.keys(store.get()!.value.threads).sort()).toEqual(['c1', 'c3', 'old'])
  })

  it('gives up after repeated conflicts', async () => {
    request.mockImplementation(async (_url: string, method: string) => (method === 'GET' ? stored(1, { threads: {} }) : res(409)))
    await expect(updateThreadEntry(PAGE, 'c1', resolve('me'), null)).rejects.toThrow('still conflicting')
  })
})
