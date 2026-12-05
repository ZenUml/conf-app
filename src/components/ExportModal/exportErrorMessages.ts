// Export / copy failure copy for ExportModal.vue.
export const EXPORT_ERROR_MESSAGE =
  "Export failed — couldn't capture the diagram. Try Refresh, then export again.";

// The capture worked; the browser refused the clipboard write (IMPACT-MAP F38).
export const CLIPBOARD_DENIED_MESSAGE =
  "Couldn't copy the image — the browser blocked clipboard access. Download the image instead.";

export function copyErrorMessage(reason: string): string {
  return reason === 'clipboard_denied' ? CLIPBOARD_DENIED_MESSAGE : EXPORT_ERROR_MESSAGE;
}
