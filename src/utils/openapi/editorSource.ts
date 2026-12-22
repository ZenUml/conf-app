import SpecListener, { updateSpec } from '@/utils/spec-listener'

interface AceEditor {
  getValue(): string
  container: HTMLElement
  resize(force?: boolean): void
  focus(): void
  isFocused(): boolean
  getCursorPosition(): { row: number; column: number }
  moveCursorTo(row: number, column: number): void
  navigateFileEnd(): void
  session: { getLength(): number; getLine(row: number): string }
  isRowVisible(row: number): boolean
  renderer: { scrollCursorIntoView(): void }
}

type SwaggerSystem = { specActions: { updateSpec: (text: string, origin?: string) => void } }

// Keep the active Ace instance local to one Swagger pane. Swagger can replace
// it on load, and Vue can close the pane without another window resize.
export function createEditorSourcePlugin() {
  let ace: AceEditor | undefined
  let observer: ResizeObserver | undefined
  let layoutFrame: number | undefined

  // Swagger debounces typing for 800 ms. Flush on leaving Ace so an immediate
  // Review or Publish includes the last keystroke.
  function flushSource() {
    if (!ace) return
    const source = ace.getValue()
    if (source !== window.specContent) window.editor.specActions.updateSpec(source, 'editor')
  }

  function dispose() {
    if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame)
    layoutFrame = undefined
    observer?.disconnect()
    observer = undefined
    ace?.container.removeEventListener('focusout', flushSource)
    ace = undefined
  }

  function updateFromStore(source: string, applyingFix: boolean) {
    const editor = ace
    // Swagger replaces the Ace session text and resets the caret to 0:0.
    // Remember EOF separately since a repair can add or remove lines.
    const cursor = applyingFix && editor ? editor.getCursorPosition() : undefined
    const cursorWasVisible = editor && cursor && editor.isRowVisible(cursor.row)
    const atEnd = editor && cursor && cursor.row === editor.session.getLength() - 1 &&
      cursor.column === editor.session.getLine(cursor.row).length
    window.updateSpec(source)
    if (!editor) return

    // Vue updates the repair bar separately from Swagger's document update.
    // Recompute wrapping and scroll bounds even when the pane size is unchanged.
    if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame)
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = undefined
      if (ace !== editor || window.specContent !== source || !editor.container.clientHeight) return
      editor.resize(true)
      if (!cursor || document.activeElement !== document.body || editor.getValue() !== source) return
      // Reclaim the space occupied by the error details before deciding if the
      // caret is offscreen. If the reader scrolled away, leave the view alone.
      const targetRow = atEnd ? editor.session.getLength() - 1 : cursor.row
      if (!cursorWasVisible && !editor.isRowVisible(targetRow)) return
      if (atEnd) editor.navigateFileEnd()
      else editor.moveCursorTo(cursor.row, cursor.column)
      editor.renderer.scrollCursorIntoView()
      editor.focus()
    })
  }

  function attach(editor: AceEditor) {
    dispose()
    ace = editor
    editor.container.addEventListener('focusout', flushSource)
    // Error and repair bars change the pane height without resizing the
    // window. Ace caches its viewport, so CSS height alone leaves stale rows.
    let previousHeight = 0
    observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (ace !== editor || !width || !height) return
      // Preserve a visible typing position when the bar opens. Don't snap
      // back to the caret if the user has scrolled away to read another line.
      const keepCaret = height < previousHeight && editor.isFocused() &&
        editor.isRowVisible(editor.getCursorPosition().row)
      previousHeight = height
      editor.resize()
      if (keepCaret) editor.renderer.scrollCursorIntoView()
    })
    observer.observe(editor.container)
  }

  function plugin(system: SwaggerSystem) {
    const listener = SpecListener(system)
    return {
      statePlugins: {
        editor: {
          wrapActions: {
            onLoad: (original: (args: { editor: AceEditor }) => unknown) => (args: { editor: AceEditor }) => {
              attach(args.editor)
              return original(args)
            },
          },
        },
        spec: {
          ...listener.statePlugins.spec,
          wrapActions: {
            updateSpec: (original: (source: string, origin?: string) => void) => {
              const notify = updateSpec(original)
              return (source: string, origin?: string) => {
                // Drop delayed echoes after a discard or an external change.
                if (origin === 'editor' && ace && (ace.getValue() !== source || source === window.specContent)) return
                notify(source, origin)
              }
            },
          },
        },
      },
    }
  }

  return { plugin, updateFromStore, dispose }
}
