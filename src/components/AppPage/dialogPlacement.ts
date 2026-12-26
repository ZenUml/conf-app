// Where an app page dialog opens. The Apps page iframe is as tall as its
// content and Confluence scrolls the outer page, so the iframe's viewport is
// the whole page: a viewport-centred dialog would open far off screen. Both
// dialogs sit on a `position: fixed; inset: 0` backdrop that covers the whole
// app iframe, and open level with the control that opened them, moved up when
// they would run past the iframe's bottom edge (which would clip them: a fixed
// element does not grow the iframe).
export const DIALOG_MARGIN = 16

/** Viewport-relative top of the control, which in the Forge iframe is its page position. */
export function anchorTop(el: EventTarget | null | undefined): number {
  return el instanceof HTMLElement ? el.getBoundingClientRect().top : DIALOG_MARGIN
}

/** The dialog's top: 40px above the anchor, kept inside [margin, viewport - height - margin]. */
export function dialogTop(anchor: number, dialogHeight: number, viewportHeight: number = window.innerHeight): number {
  const wanted = anchor - 40
  const lowest = viewportHeight - dialogHeight - DIALOG_MARGIN
  return Math.max(DIALOG_MARGIN, Math.min(wanted, lowest))
}
