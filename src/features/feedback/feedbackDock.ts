import { onBeforeUnmount, onMounted } from 'vue'

/*
 * Where the editor's feedback button sits. Inside an editor the button is a
 * small round control in the bottom-right corner (Figma 03.06 v2, option C).
 * Each editor knows its own chrome, so it publishes the corner offsets as CSS
 * variables on the document root and FeedbackHost reads them:
 *
 *   right  = var(--zenuml-feedback-right, 16px)
 *   bottom = max(var(--zenuml-feedback-bottom, 16px), var(--zenuml-feedback-clear-bottom, 0px))
 *
 * The clear-bottom variable lifts the button above a card that floats in the
 * same corner (the MCP promo) while that card is on screen.
 */
export const FEEDBACK_RIGHT_VAR = '--zenuml-feedback-right'
export const FEEDBACK_BOTTOM_VAR = '--zenuml-feedback-bottom'
export const FEEDBACK_CLEAR_BOTTOM_VAR = '--zenuml-feedback-clear-bottom'

const CARD_GAP_PX = 12

export interface FeedbackDock {
  right: number
  bottom: number
}

// Diagram mode: in the footer strip, left of draw.io's own footer icon.
// Board mode has no footer; its zoom bar holds the corner, so sit above it.
export function graphFeedbackDock(mode: string): FeedbackDock {
  return mode === 'board' ? { right: 16, bottom: 64 } : { right: 52, bottom: 0 }
}

export function setFeedbackDock(dock: FeedbackDock): void {
  const style = document.documentElement.style
  style.setProperty(FEEDBACK_RIGHT_VAR, `${dock.right}px`)
  style.setProperty(FEEDBACK_BOTTOM_VAR, `${dock.bottom}px`)
}

export function clearFeedbackDock(): void {
  const style = document.documentElement.style
  style.removeProperty(FEEDBACK_RIGHT_VAR)
  style.removeProperty(FEEDBACK_BOTTOM_VAR)
}

/**
 * Keeps the feedback button above a card for as long as the card is rendered.
 * Returns a callback ref: bind it with `:ref="clearanceRef"` (template) or
 * `{ ref: clearanceRef }` (render function). Vue calls it with the element or
 * component when the card appears and with null when it goes.
 */
export function useFeedbackClearance(): (target: unknown) => void {
  const style = document.documentElement.style
  let card: Element | null = null
  const update = () => {
    if (!card) {
      style.removeProperty(FEEDBACK_CLEAR_BOTTOM_VAR)
      return
    }
    const clearance = Math.max(0, Math.round(window.innerHeight - card.getBoundingClientRect().top + CARD_GAP_PX))
    style.setProperty(FEEDBACK_CLEAR_BOTTOM_VAR, `${clearance}px`)
  }
  onMounted(() => window.addEventListener('resize', update))
  onBeforeUnmount(() => {
    window.removeEventListener('resize', update)
    style.removeProperty(FEEDBACK_CLEAR_BOTTOM_VAR)
  })
  return (target: unknown) => {
    const el = (target as { $el?: unknown } | null)?.$el ?? target
    card = el instanceof Element ? el : null
    update()
  }
}
