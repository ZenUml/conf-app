import SpecListener, { updateSpec } from '@/utils/spec-listener'

interface AceEditor {
  getValue(): string
  container: HTMLElement
}

// Swagger debounces typing for 800 ms. Flush on leaving Ace so an immediate
// Review or Publish includes the last keystroke. Keep its normal validation
// debounce during typing, especially for large specifications.
export function editorSourcePlugin(system: { specActions: { updateSpec: (text: string, origin?: string) => void } }) {
  const plugin = SpecListener(system)
  let ace: AceEditor | undefined
  return {
    statePlugins: {
      editor: {
        wrapActions: {
          onLoad: (original: (args: { editor: AceEditor }) => unknown) => (args: { editor: AceEditor }) => {
            ace = args.editor
            ace.container.addEventListener('focusout', () => {
              const source = args.editor.getValue()
              if (source !== window.specContent) window.editor.specActions.updateSpec(source, 'editor')
            })
            return original(args)
          },
        },
      },
      spec: {
        ...plugin.statePlugins.spec,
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
