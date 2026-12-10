import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { commentModeHint, commentModeHintShort, pickCommentHintForm, HINT_ICON_WIDTH } from './headerEntry'

// Conf App division decision on PR #1575 (2026-12-11): at 221 and 300 px the
// hint showed a few clipped characters ("C…"). When the full sentence does not
// fit, the header shows a short form, and below that the icon plus "Esc". The
// full sentence stays the accessible text.
const store = (state: { placing?: boolean; moving?: boolean }) => ({ state: reactive({ placing: false, moving: false, ...state }) }) as any
const measure = (text: string) => text.length * 7

describe('comment-mode hint forms', () => {
  it('has a short form for placing and for moving a pin', () => {
    expect(commentModeHint(store({ placing: true }))).toBe('Click a point on the diagram to comment · Esc to cancel')
    expect(commentModeHintShort(store({ placing: true }))).toBe('Click to comment · Esc')
    expect(commentModeHintShort(store({ moving: true }))).toBe('Click the new spot · Esc')
    expect(commentModeHintShort(store({}))).toBe('')
  })

  it('shows the full sentence when it fits, else the short form, else the icon and "Esc"', () => {
    const full = commentModeHint(store({ placing: true }))
    const short = commentModeHintShort(store({ placing: true }))
    expect(pickCommentHintForm(measure(full), full, short, measure)).toBe('full')
    expect(pickCommentHintForm(measure(full) - 1, full, short, measure)).toBe('short')
    expect(pickCommentHintForm(measure(short), full, short, measure)).toBe('short')
    expect(pickCommentHintForm(measure(short) - 1, full, short, measure)).toBe('icon')
    expect(HINT_ICON_WIDTH(measure)).toBe(16 + 4 + 21)
    expect(pickCommentHintForm(HINT_ICON_WIDTH(measure), full, short, measure)).toBe('icon')
  })

  // Staging, head f117c3b25: with less room than the icon and "Esc", the icon
  // form was still picked and showed clipped ("E", or nothing but the icon).
  // Below the icon form nothing is shown; the live region still announces it.
  // Staging, head 263498f94: at 221 px the last stage leaves 29 px, less
  // than the icon and "Esc" (41 px), so no hint showed at all. The icon alone
  // (16 px) still marks comment mode without clipped text.
  it('shows the icon alone when the icon and "Esc" do not fit, and nothing below 16 px', () => {
    const full = commentModeHint(store({ placing: true }))
    const short = commentModeHintShort(store({ placing: true }))
    expect(pickCommentHintForm(HINT_ICON_WIDTH(measure) - 1, full, short, measure)).toBe('mark')
    expect(pickCommentHintForm(16, full, short, measure)).toBe('mark')
    expect(pickCommentHintForm(15, full, short, measure)).toBe('none')
    expect(pickCommentHintForm(0, full, short, measure)).toBe('none')
  })
})
