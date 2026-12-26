// src/utils/clipboard.ts
//
// The one text clipboard write for the app. Forge iframes may deny the async
// Clipboard API, so a failure falls back to execCommand('copy') on a hidden
// textarea. Resolves false when both fail, so the caller can show its own
// "copy failed" state. Writes text/plain only.
//
// Not covered here: GenericViewer's ClipboardItem write that keeps Safari's
// user activation across an await (#442), and the PNG blob write in
// ExportModal/useExportEngine.ts.
export async function writeClipboard(text: string): Promise<boolean> {
  return (await writeClipboardWithMethod(text)) !== null
}

// Same write, but names the path that worked so a caller can report it.
// null when both paths failed.
export async function writeClipboardWithMethod(text: string): Promise<'clipboard_api' | 'exec_command' | null> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return 'clipboard_api'
    } catch {
      /* fall through to the legacy path */
    }
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.top = '-9999px'
    textarea.setAttribute('readonly', '')
    // A native modal makes the rest of the page inert. Selecting a textarea
    // outside it can report success without copying anything.
    const focused = document.activeElement
    const host = focused?.closest('dialog[open]') ?? document.querySelector('dialog[open]') ?? document.body
    host.appendChild(textarea)
    try {
      textarea.select()
      textarea.setSelectionRange(0, text.length)
      return document.execCommand('copy') ? 'exec_command' : null
    } finally {
      textarea.remove()
      if (host !== document.body && focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  } catch {
    return null
  }
}
