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

/** Smallest height a capped menu keeps: one item and the popover padding. */
export const MIN_MENU_HEIGHT = 36

/**
 * A menu that opens downward in a short frame (#1600 round 4, A3: 199 px
 * and short Mermaid macros) ran past the bottom, and the iframe cut its last
 * items off. Returns a height cap that ends the menu `inset` px above the
 * bottom. If width fitting will reflow the menu, its unwrapped bottom is unknown.
 */
export function fitMenuHeight(
  menu: { top: number; bottom?: number },
  frame: { bottom: number },
  inset = 4,
): number | null {
  const hi = frame.bottom - inset
  if (menu.bottom != null && menu.bottom <= hi) return null
  return Math.max(MIN_MENU_HEIGHT, Math.floor(hi - menu.top))
}

export interface MenuFit { shift: number; maxWidth: number | null; maxHeight: number | null }

/**
 * The popover fits the visible part of its viewer frame. A fit-content embed
 * can scroll sideways inside the macro iframe, so the frame alone is not the
 * clipping boundary (#1614).
 */
export function measureMenuHeight(popover: HTMLElement, willWrap = false): number | null {
  const frame = popover.closest('.viewer-frame')?.getBoundingClientRect()
  const bottom = Math.min(frame && frame.width > 0 && frame.height > 0 ? frame.bottom : Infinity, window.innerHeight || Infinity)
  const rect = popover.getBoundingClientRect()
  return Number.isFinite(bottom) ? fitMenuHeight(willWrap ? { top: rect.top } : rect, { bottom }) : null
}

export function measureMenuFit(popover: HTMLElement | undefined | null): MenuFit {
  if (!popover) return { shift: 0, maxWidth: null, maxHeight: null }
  const frame = popover.closest('.viewer-frame')?.getBoundingClientRect()
  const hasFrame = !!frame && frame.width > 0
  const bounds = {
    left: Math.max(0, hasFrame ? frame.left : 0),
    right: Math.min(document.documentElement.clientWidth || window.innerWidth, hasFrame ? frame.right : Infinity),
  }
  return { ...fitMenuInFrame(popover.getBoundingClientRect(), bounds), maxHeight: measureMenuHeight(popover) }
}
