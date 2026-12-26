import { mount } from '@vue/test-utils'
import { computed, markRaw, nextTick, reactive } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import DiagramCommentEntry from './DiagramCommentEntry.vue'

// Figma Conf App 07.10 (PR #1575, F15 group): the Comment button in the
// viewer header. F28/F29: it did grow on hover and moved under the pointer.
const source = readFileSync(resolve(__dirname, './DiagramCommentEntry.vue'), 'utf-8')

function entry(open: number, pins = true, compact = false) {
  const store = markRaw({
    setup: { pins },
    canComment: true,
    state: reactive({ placing: false, listOpen: false }),
    open: computed(() => Array(open).fill({})),
    togglePlacing: vi.fn(),
  }) as any
  return { store, wrapper: mount(DiagramCommentEntry, { props: { store, compact } }) }
}

describe('DiagramCommentEntry (header Comment button)', () => {
  // Condition 3 (narrow macros): from header stage 2 the button drops its
  // label like Fullscreen; the icon, the count and the accessible name stay.
  // Staging afdd0fdf7, 221px macro: the button is loaded on demand, so the
  // header measured its row before the button was there and never again.
  // It reports when it is in the row so the header measures once more.
  it('reports when it is in the row (ready), once', () => {
    const { wrapper } = entry(4)
    expect(wrapper.emitted('ready')).toHaveLength(1)
  })

  it('compact: no visible label, same accessible name and count', () => {
    const { wrapper } = entry(2, true, true)
    expect(wrapper.find('.comment-label').exists()).toBe(false)
    expect(wrapper.get('[data-testid="comment-trigger"]').attributes('aria-label')).toBe('Comment (C), 2 open')
    expect(wrapper.get('[data-testid="comment-count"]').text()).toBe('2')
  })

  it('its accessible name says Comment, the shortcut and the open count', () => {
    expect(entry(0).wrapper.get('[data-testid="comment-trigger"]').attributes('aria-label')).toBe('Comment (C)')
    expect(entry(1).wrapper.get('[data-testid="comment-trigger"]').attributes('aria-label')).toBe('Comment (C), 1 open')
    expect(entry(4).wrapper.get('[data-testid="comment-trigger"]').attributes('aria-label')).toBe('Comment (C), 4 open')
  })

  it('in comment mode it says how to leave, and is pressed', async () => {
    const { store, wrapper } = entry(2)
    store.state.placing = true
    await nextTick()
    const trigger = wrapper.get('[data-testid="comment-trigger"]')
    expect(trigger.attributes('aria-label')).toBe('Leave comment mode, 2 open')
    expect(trigger.attributes('aria-pressed')).toBe('true')
  })

  it('shows its label at rest and does not change size on hover or focus (F28, F29)', () => {
    const { wrapper } = entry(3)
    expect(wrapper.get('.comment-label').text()).toBe('Comment')
    expect(source).not.toMatch(/:hover[^{]*\{[^}]*width/)
    expect(source).not.toMatch(/:focus-visible[^{]*\{[^}]*width/)
    expect(source).not.toMatch(/position:\s*(fixed|absolute)/)
    expect(source).toMatch(/\.comment-entry \{[^}]*flex: none;[^}]*white-space: nowrap;/)
  })

  it('the count is part of the button group, not a badge over the diagram (F18), and opens the list', async () => {
    const { store, wrapper } = entry(3)
    const count = wrapper.get('[data-testid="comment-count"]')
    expect(count.text()).toBe('3')
    await count.trigger('click')
    expect(store.state.listOpen).toBe(true)
    expect(count.attributes('aria-pressed')).toBe('true')
  })

  it('OpenAPI and AsyncAPI (no pins): the button opens the list', async () => {
    const { store, wrapper } = entry(0, false)
    await wrapper.get('[data-testid="comment-trigger"]').trigger('click')
    expect(store.state.listOpen).toBe(true)
    expect(store.togglePlacing).not.toHaveBeenCalled()
  })
})

// F26 (Figma 07.08 panel H): no Comment button for a reader who cannot
// comment. The smallest entry that keeps the threads reachable: the open count,
// which opens the list; nothing when there is nothing open.
describe('DiagramCommentEntry for a reader who cannot comment', () => {
  function readOnly(open: number, pins = true) {
    const store = markRaw({
      setup: { pins },
      canComment: false,
      state: reactive({ placing: false, listOpen: false }),
      open: computed(() => Array(open).fill({})),
      togglePlacing: vi.fn(),
      startPlacing: vi.fn(),
    }) as any
    return { store, wrapper: mount(DiagramCommentEntry, { props: { store } }) }
  }

  it('no Comment button; the count opens the list and never starts comment mode', async () => {
    const { store, wrapper } = readOnly(3)
    expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
    const count = wrapper.get('[data-testid="comment-count"]')
    expect(count.attributes('aria-label')).toBe('3 open comments: show all')
    await count.trigger('click')
    expect(store.state.listOpen).toBe(true)
    expect(store.togglePlacing).not.toHaveBeenCalled()
  })

  it('the C key is not offered (no shortcut in the title)', () => {
    const { wrapper } = readOnly(1)
    expect(wrapper.html()).not.toContain('(C)')
  })
})
