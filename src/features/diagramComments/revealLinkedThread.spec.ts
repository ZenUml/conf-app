import { describe, expect, it, vi } from 'vitest'
import { computed, reactive } from 'vue'
import { revealLinkedThread, revealThread } from './revealLinkedThread'

// A back-link ("On diagram" in the Confluence comment, or Copy link) opens its thread.
function fakeComments(threads: Array<{ id: string; nonce: string; graphPage?: number; resolved?: boolean; pin?: boolean }>) {
  const setup = reactive({ graphPage: 0 })
  const state = reactive({ listOpen: false, listTab: 'open' as 'open' | 'resolved' })
  const list = reactive([...threads])
  const view = computed(() => list.map(t => {
    const pin = t.pin === false ? null : { x: 10, y: 10, ...(t.graphPage ? { graphPage: t.graphPage } : {}) }
    return { root: { id: t.id, nonce: t.nonce }, pin, resolved: !!t.resolved, elsewhere: !!pin && (t.graphPage ?? 0) !== setup.graphPage }
  }))
  const select = vi.fn()
  const refresh = vi.fn(async () => {})
  return { setup, threads: list, comments: { view, state, select, refresh } }
}

describe('revealLinkedThread', () => {
  it('a pin on another draw.io page: switches to that page, then shows the pin (no list)', async () => {
    const { setup, comments } = fakeComments([{ id: '7', nonce: 'n7', graphPage: 1 }])
    const showPage = vi.fn(async (index: number) => { setup.graphPage = index; return true })
    await revealLinkedThread(comments, 'n7', showPage)
    expect(showPage).toHaveBeenCalledWith(1)
    expect(comments.state.listOpen).toBe(false)
    expect(comments.select).toHaveBeenCalledWith('7')
  })

  it('the page cannot be shown: falls back to the list', async () => {
    const { comments } = fakeComments([{ id: '7', nonce: 'n7', graphPage: 3 }])
    await revealLinkedThread(comments, 'n7', async () => false)
    expect(comments.state.listOpen).toBe(true)
    expect(comments.select).toHaveBeenCalledWith('7')
  })

  it('a pin on this page: no page switch, no list', async () => {
    const { comments } = fakeComments([{ id: '7', nonce: 'n7' }])
    const showPage = vi.fn()
    await revealLinkedThread(comments, 'n7', showPage)
    expect(showPage).not.toHaveBeenCalled()
    expect(comments.state.listOpen).toBe(false)
  })

  it('a resolved thread opens in the Resolved tab; no page switch', async () => {
    const { comments } = fakeComments([{ id: '7', nonce: 'n7', graphPage: 1, resolved: true }])
    const showPage = vi.fn()
    await revealLinkedThread(comments, 'n7', showPage)
    expect(showPage).not.toHaveBeenCalled()
    expect(comments.state).toMatchObject({ listOpen: true, listTab: 'resolved' })
  })

  it('an unknown nonce does nothing', async () => {
    const { comments } = fakeComments([{ id: '7', nonce: 'n7' }])
    await revealLinkedThread(comments, 'other', vi.fn())
    expect(comments.select).not.toHaveBeenCalled()
  })

  it('a thread posted after this page loaded: reads the comments again, then opens it', async () => {
    const { threads, comments } = fakeComments([])
    comments.refresh.mockImplementation(async () => { threads.push({ id: '8', nonce: 'n8' }) })
    await revealLinkedThread(comments, 'n8', vi.fn())
    expect(comments.refresh).toHaveBeenCalledTimes(1)
    expect(comments.select).toHaveBeenCalledWith('8')
  })
})

// F22: the list row and the back-link share one path, so a row for a pin on
// another draw.io page switches the viewer to that page too.
describe('revealThread (by id: the list row)', () => {
  it('a row for a pin on another draw.io page switches to that page and opens it at the pin', async () => {
    const { setup, comments } = fakeComments([{ id: '7', nonce: 'n7', graphPage: 1 }])
    comments.state.listOpen = true
    const showPage = vi.fn(async (index: number) => { setup.graphPage = index; return true })
    await revealThread(comments, '7', showPage)
    expect(showPage).toHaveBeenCalledWith(1)
    expect(comments.select).toHaveBeenCalledWith('7')
  })

  it('a row on this page: no switch', async () => {
    const { comments } = fakeComments([{ id: '7', nonce: 'n7' }])
    const showPage = vi.fn()
    await revealThread(comments, '7', showPage)
    expect(showPage).not.toHaveBeenCalled()
    expect(comments.select).toHaveBeenCalledWith('7')
  })
})
