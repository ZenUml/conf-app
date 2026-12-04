import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import {
  FEEDBACK_CLEAR_BOTTOM_VAR,
  clearFeedbackDock,
  graphFeedbackDock,
  setFeedbackDock,
  useFeedbackClearance,
} from './feedbackDock'

const rootStyle = () => document.documentElement.style

describe('feedbackDock', () => {
  afterEach(() => {
    clearFeedbackDock()
    rootStyle().removeProperty(FEEDBACK_CLEAR_BOTTOM_VAR)
    vi.unstubAllGlobals()
  })

  it('places the graph button in the footer strip in Diagram mode and above the zoom bar in Board mode', () => {
    expect(graphFeedbackDock('diagram')).toEqual({ right: 52, bottom: 0 })
    expect(graphFeedbackDock('board')).toEqual({ right: 16, bottom: 64 })
  })

  it('publishes the offsets as CSS variables and removes them again', () => {
    setFeedbackDock({ right: 52, bottom: 0 })
    expect(rootStyle().getPropertyValue('--zenuml-feedback-right')).toBe('52px')
    expect(rootStyle().getPropertyValue('--zenuml-feedback-bottom')).toBe('0px')
    clearFeedbackDock()
    expect(rootStyle().getPropertyValue('--zenuml-feedback-right')).toBe('')
    expect(rootStyle().getPropertyValue('--zenuml-feedback-bottom')).toBe('')
  })

  it('lifts the button above a visible card and drops it back when the card goes', async () => {
    vi.stubGlobal('innerHeight', 1000)
    const shown = ref(true)
    const Card = defineComponent({
      setup() {
        const clearanceRef = useFeedbackClearance()
        return () => (shown.value
          ? h('div', { ref: clearanceRef, 'data-testid': 'card' })
          : null)
      },
    })
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 700 } as DOMRect)
    const wrapper = mount(Card, { attachTo: document.body })
    // 12px gap above the card: 1000 - 700 + 12
    expect(rootStyle().getPropertyValue(FEEDBACK_CLEAR_BOTTOM_VAR)).toBe('312px')

    shown.value = false
    await flushPromises()
    expect(rootStyle().getPropertyValue(FEEDBACK_CLEAR_BOTTOM_VAR)).toBe('')
    wrapper.unmount()
    rect.mockRestore()
  })
})
