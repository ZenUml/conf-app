import { describe, it, expect, vi } from 'vitest'
import { fetchPageMetaBulk, PAGE_META_CHUNK_SIZE } from './fetchPageMetaBulk'

const BASE = 'https://example.atlassian.net/wiki'

describe('fetchPageMetaBulk', () => {
  it('reads title and absolute URL for each page from one bulk call', async () => {
    const get = vi.fn().mockResolvedValue({
      _links: { base: BASE },
      results: [
        { id: '1', title: 'One', _links: { webui: '/spaces/SD/pages/1/One' } },
        { id: '2', title: 'Two', _links: { webui: '/spaces/SD/pages/2/Two' } },
      ],
    })

    const metas = await fetchPageMetaBulk(['1', '2', '2'], get)

    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('/wiki/api/v2/pages?id=1&id=2&limit=250')
    expect(metas.get('1')).toEqual({ title: 'One', url: `${BASE}/spaces/SD/pages/1/One` })
    expect(metas.get('2')).toEqual({ title: 'Two', url: `${BASE}/spaces/SD/pages/2/Two` })
  })

  it('splits more than 250 ids into chunks', async () => {
    const ids = Array.from({ length: PAGE_META_CHUNK_SIZE + 1 }, (_, i) => String(i + 1))
    const get = vi.fn().mockResolvedValue({ results: [] })

    await fetchPageMetaBulk(ids, get)

    expect(get).toHaveBeenCalledTimes(2)
    expect(String(get.mock.calls[1][0])).toBe(`/wiki/api/v2/pages?id=${PAGE_META_CHUNK_SIZE + 1}&limit=250`)
  })

  it('leaves a failed chunk and missing pages absent', async () => {
    const ids = Array.from({ length: PAGE_META_CHUNK_SIZE + 1 }, (_, i) => String(i + 1))
    const get = vi
      .fn()
      .mockResolvedValueOnce({ _links: { base: BASE }, results: [{ id: '1', title: 'One', _links: {} }] })
      .mockRejectedValueOnce(new Error('500'))

    const metas = await fetchPageMetaBulk(ids, get)

    expect(metas.get('1')).toEqual({ title: 'One', url: undefined })
    expect(metas.has('2')).toBe(false)
    expect(metas.has(String(PAGE_META_CHUNK_SIZE + 1))).toBe(false)
  })

  it('makes no call for an empty list', async () => {
    const get = vi.fn()
    expect((await fetchPageMetaBulk([], get)).size).toBe(0)
    expect(get).not.toHaveBeenCalled()
  })
})
