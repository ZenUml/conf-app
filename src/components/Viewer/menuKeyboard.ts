/**
 * Keyboard model for the viewer header menus (OverflowMenu "More"), per the staged-header prototype and the WAI-ARIA menu
 * button pattern: ↑ ↓ wrap, Home / End jump, Escape closes and returns focus
 * to the trigger, Tab closes and lets focus move on.
 *
 * Escape is consumed here (preventDefault + stopPropagation) so one press
 * closes one layer: it must not also reach the Fullscreen exit or the Source
 * panel's Escape handling.
 */
/** What the arrow keys walk and what gets initial focus: plain and checkbox items alike. */
export const MENU_ITEM_SELECTOR = '[role="menuitem"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])'

export function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
}

export function handleMenuKeydown(
  event: KeyboardEvent,
  menu: HTMLElement,
  actions: { close: () => void; dismiss: () => void },
): void {
  const items = menuItems(menu)
  const index = items.indexOf(document.activeElement as HTMLElement)
  const go = (next: number) => {
    event.preventDefault()
    if (!items.length) return
    items[(next + items.length) % items.length].focus()
  }
  switch (event.key) {
    case 'ArrowDown': go(index + 1); break
    case 'ArrowUp': go(index < 0 ? items.length - 1 : index - 1); break
    case 'Home': go(0); break
    case 'End': go(items.length - 1); break
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      actions.close()
      break
    case 'Tab':
      actions.dismiss()
      break
    default:
  }
}

/**
 * Header menus are right-anchored to their trigger. In a narrow macro that
 * can put the popover past either edge of the viewer frame (#1600: a 221 px
 * macro, More with Edit and Fullscreen after it, ran the menu 140 px past the
 * right edge). Returns how far to move the popover sideways, and a width cap
 * when the frame is narrower than the menu, so it sits `inset` px inside both
 * edges. Rects are viewport coordinates.
 */
export function fitMenuInFrame(
  menu: { left: number; right: number },
  frame: { left: number; right: number },
  inset = 4,
): { shift: number; maxWidth: number | null } {
  const lo = frame.left + inset
  const hi = frame.right - inset
  // A capped menu shrinks toward its right anchor, so place that edge: then
  // any width up to the cap starts at or after `lo`.
  if (menu.right - menu.left > hi - lo) return { shift: hi - menu.right, maxWidth: hi - lo }
  if (menu.left < lo) return { shift: lo - menu.left, maxWidth: null }
  if (menu.right > hi) return { shift: hi - menu.right, maxWidth: null }
  return { shift: 0, maxWidth: null }
}

/** The popover's fit inside its nearest .viewer-frame, else the viewport. */
export function measureMenuFit(popover: HTMLElement | undefined | null): { shift: number; maxWidth: number | null } {
  if (!popover) return { shift: 0, maxWidth: null }
  const frame = popover.closest('.viewer-frame')?.getBoundingClientRect()
  const bounds = frame && frame.width > 0 ? frame : { left: 0, right: window.innerWidth }
  return fitMenuInFrame(popover.getBoundingClientRect(), bounds)
}
