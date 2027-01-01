import type { Surface } from '@/utils/analytics/catalog'

/** Where the load-failed panel is on screen: on the page, fullscreen, or a dialog. */
export function loadFailedSurface(context: any): Surface {
  const macroMode = context?.extension?.modal?.macroMode
  if (!macroMode) return 'viewer'
  // The byline dialog opens with macroMode 'fullscreen' but is a dialog.
  const byline = String(context?.moduleKey ?? '').startsWith('zenuml-byline')
  return macroMode === 'fullscreen' && !byline ? 'fullscreen' : 'modal'
}
