import { loadedCustomContentVersion } from '@/features/feedback/loadedCustomContentVersion'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId'
import { callRemote } from '@/utils/requestUtil'
import { isBrowserAnalyticsMuted } from './browserAnalyticsGate'

// Cache and revalidation can race. Use the envelope for the document mounted,
// even if the background fetch has already observed a newer version.
let mounted: { id: string; version?: number } | undefined
export function pilotDocument(id: string, version?: number) {
  mounted = { id, version }
}

let stop: (() => void) | undefined

// Observe the rendered diagram inside its Forge iframe. The browser clips the
// intersection to ancestor viewports. This measures exposure, never approval.
export function observePilot(format: string) {
  stop?.()
  const context = forgeGlobal.forgeContext
  if (
    context?.extension?.modal?.openExport ||
    !context?.accountId ||
    !context.cloudId ||
    isBrowserAnalyticsMuted(context.environmentType)
  )
    return
  const id = resolveEffectiveCustomContentId(context)
  if (!id || !/^\d+$/.test(id)) return
  const version = mounted?.id === id ? mounted.version : loadedCustomContentVersion(id)
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  stop = () => {
    controller.abort()
    clearTimeout(timer)
  }
  const cleanup = stop
  async function send(name: string, visibleMs = 0) {
    const events = { name, id, version, format, visibleMs, nonce: crypto.randomUUID(), at: Date.now() }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await callRemote('/forge-user-behavior', 'POST', { eventType: 'pilot_v1', events })
        if (!result?.active) cleanup()
        return
      } catch {
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
      }
    }
  }
  void send('diagram_rendered').catch(cleanup)
  window.addEventListener('pagehide', cleanup, { signal, once: true })
  const selectors: Record<string, string> = {
    sequence: '.zenuml > div',
    mermaid: '.mermaid-diagram svg',
    plantuml: '.plantuml-render svg',
    graph: '.graph-viewer-canvas',
    markdown: '.markdown-document article',
    openapi: '#swagger-ui',
    asyncapi: '.asyncapi-react-root',
  }
  const target = selectors[format] ? document.querySelector(selectors[format]) : null
  if (!target || !window.IntersectionObserver) return
  let inView = false
  let visibleSent = false
  function update() {
    clearTimeout(timer)
    if (visibleSent || !inView || document.visibilityState !== 'visible') return
    const start = performance.now()
    timer = setTimeout(() => {
      if (signal.aborted || !target?.isConnected || document.visibilityState !== 'visible') return
      visibleSent = true
      void send('diagram_visible', Math.round(performance.now() - start)).catch(cleanup)
    }, 1000)
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        inView =
          entry.isIntersecting &&
          entry.intersectionRatio >= 0.5 &&
          entry.intersectionRect.width > 0 &&
          entry.intersectionRect.height > 0
        update()
      }
    },
    { threshold: [0, 0.5] },
  )
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  observer.observe(target)
  document.addEventListener('visibilitychange', update, { signal })
  function click(event: Event) {
    if (!event.isTrusted || document.visibilityState !== 'visible') return
    target?.removeEventListener('click', click, true)
    void send('diagram_interacted').catch(cleanup)
  }
  target.addEventListener('click', click, { signal, capture: true })
}
