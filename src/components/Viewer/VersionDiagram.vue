<template>
  <div ref="viewport" class="version-diagram" role="region" aria-label="Diagram preview" tabindex="0">
    <p v-if="message" class="message" role="status">{{ message }}</p>
    <div v-else class="canvas">
      <div class="drawing" :style="{ zoom: safeZoom * fitScale + '%' }">
        <img v-if="preview?.kind === 'image'" ref="image" @load="measure" :src="preview.url" :alt="imageLabel" @error="onImageError" />
        <article v-else-if="preview?.kind === 'document'" class="document"
          :class="{ 'markdown-document': diagram.diagramType === DiagramType.Markdown }" v-html="preview.html"></article>
        <article v-else-if="preview?.kind === 'openapi'" class="document">
          <h2>{{ preview.title }}</h2>
          <p>{{ preview.version }}</p>
          <p v-if="preview.description">{{ preview.description }}</p>
          <ul v-if="preview.operations.length" class="operations">
            <li v-for="operation in preview.operations" :key="operation.method + operation.path">
              <strong>{{ operation.method }}</strong>
              <code>{{ operation.path }}</code>
              <span v-if="operation.summary">{{ operation.summary }}</span>
            </li>
          </ul>
        </article>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import { resolveGraphXml } from '@/utils/graph/boardDocument'

type Operation = { method: string; path: string; summary?: string }
type Preview =
  | { kind: 'image'; url: string }
  | { kind: 'document'; html: string }
  | { kind: 'openapi'; title: string; version: string; description?: string; operations: Operation[] }

const props = defineProps<{ diagram: Diagram; zoom: number }>()
const preview = shallowRef<Preview | null>(null)
const message = shallowRef('Rendering version…')
const safeZoom = computed(() => Number.isFinite(props.zoom) && props.zoom > 0 ? props.zoom : 100)
const viewport = shallowRef<HTMLElement>()
const image = shallowRef<HTMLImageElement>()
const fitScale = shallowRef(1)
let resize: ResizeObserver | undefined
// Zoom is relative to the fitted image. Measure natural pixels so resizing the
// sidebar or changing zoom cannot feed back into the next measurement.
function measure() {
  const area = viewport.value
  const img = image.value
  if (!area || !img?.naturalWidth || !img.naturalHeight) return
  fitScale.value = Math.max(0.01, Math.min(2, (area.clientWidth - 48) / img.naturalWidth, (area.clientHeight - 48) / img.naturalHeight))
}
onMounted(() => {
  if (viewport.value && typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(measure)
    resize.observe(viewport.value)
  }
})
onBeforeUnmount(() => resize?.disconnect())
const imageLabel = computed(() => props.diagram.title?.trim() || 'Diagram for this version')
const source = computed(() => {
  const diagram = props.diagram
  switch (diagram.diagramType) {
    case DiagramType.Mermaid: return diagram.mermaidCode ?? ''
    case DiagramType.PlantUml: return diagram.plantUmlCode ?? ''
    case DiagramType.Markdown: return diagram.markdownCode ?? ''
    case DiagramType.Graph: return resolveGraphXml(diagram) ?? ''
    default: return diagram.code ?? ''
  }
})

const failureMessage = props.diagram.diagramType === DiagramType.Graph
  ? 'Unable to render this version.'
  : 'Unable to render this version. Open Code to view its source.'
let nextMermaidId = 0

function onImageError() {
  message.value = failureMessage
}

function svgImage(svg: string): string {
  const template = document.createElement('template')
  template.innerHTML = svg
  const image = template.content.querySelector('svg')
  if (!image) throw new Error('Missing diagram image')
  // A Mermaid SVG may carry a percentage width intended for its live host.
  // Give the image its intrinsic viewBox dimensions so the pane can scroll.
  const viewBox = image.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    for (const [name, size] of [['width', viewBox[2]], ['height', viewBox[3]]] as const) {
      if (!/^\d+(?:\.\d+)?(?:px)?$/.test(image.getAttribute(name) ?? '')) {
        image.setAttribute(name, String(size))
      }
    }
  }
  // An SVG used as an image cannot execute scripts or load external resources.
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(image))
}

async function renderMermaidImage(id: string, code: string): Promise<string> {
  // Mermaid draws temporary live DOM. Keep image nodes and user-provided
  // styles out of that pass so it doesn't resolve the preview's linked assets.
  if (/\bimg\s*:|\bthemeCSS\s*["']?\s*:|\burl\s*\(|@import|<\s*(?:img|image|link|iframe|object|embed|style|script)\b/i.test(code)) {
    throw new Error('Unsupported Mermaid preview assets')
  }
  const { renderMermaid } = await import('@/utils/mermaid/renderMermaid')
  return svgImage((await renderMermaid(id, code)).svg)
}

async function renderMarkdown(code: string): Promise<string> {
  const { renderMarkdownDocument } = await import('@/utils/markdown/renderMarkdownDocument')
  const result = await renderMarkdownDocument(code, async (id, block) => {
    try {
      const url = await renderMermaidImage(id, block)
      const image = document.createElement('img')
      image.src = url
      image.alt = 'Mermaid diagram'
      return { svg: image.outerHTML }
    } catch {
      return { svg: '<p>Unable to render this Mermaid diagram.</p>' }
    }
  })
  // ReactMarkdown escapes raw HTML. Remove remote images and make links
  // inert before the result enters the live document.
  const template = document.createElement('template')
  template.innerHTML = result.html
  for (const preload of template.content.querySelectorAll('link')) preload.remove()
  for (const link of template.content.querySelectorAll('a')) link.replaceWith(...link.childNodes)
  for (const image of template.content.querySelectorAll('img')) {
    if (!image.src.startsWith('data:image/svg+xml;charset=utf-8,')) image.replaceWith(image.alt)
  }
  return template.innerHTML
}

type DrawioGraph = {
  getModel: () => unknown
  getLabel: (cell: unknown) => string
  getCurrentCellStyle: (cell: unknown) => { html?: string | number }
  getImageFromBundles: () => string | null
  setEnabled: (enabled: boolean) => void
  getSvg: () => Element
  destroy: () => void
}
type DrawioWindow = Window & {
  Graph: new (container: HTMLElement) => DrawioGraph
  Editor: { parseDiagramNode: (node: Element) => Element | null }
  mxCodec: new (doc: Document) => { decode: (node: Element, into: unknown) => void }
}

// Draw.io places labels in a live measurement node before exporting the SVG.
// Restrict rich text in an inert template first, including placeholders resolved
// by Graph.getLabel. Draw.io still applies its normal HTML sanitizer afterwards.
function snapshotLabel(label: string): string {
  const template = document.createElement('template')
  template.innerHTML = label
  for (const el of template.content.querySelectorAll('*')) {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml'
      || /^(script|style|template|iframe|object|noscript)$/i.test(el.localName)) {
      el.remove()
      continue
    }
    if (!/^(h[1-6]|div|p|br|span|b|strong|i|em|u|s|sub|sup|code|pre|font|ul|ol|li|table|tbody|tr|td|th)$/.test(el.localName)) {
      el.replaceWith(...el.childNodes)
      continue
    }
    if (!el.hasAttributes()) continue
    const style = (el as HTMLElement).style
    const safe = document.createElement('span').style
    if (el.localName === 'font') safe.color = el.getAttribute('color') ?? ''
    for (const key of ['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-align',
      'text-decoration-line', 'line-height', 'margin-top', 'margin-bottom']) {
      const value = style.getPropertyValue(key)
      if (value && !/var\(|attr\(/i.test(value)) safe.setProperty(key, value)
    }
    for (const name of el.getAttributeNames()) el.removeAttribute(name)
    if (safe.cssText) el.setAttribute('style', safe.cssText)
  }
  return template.innerHTML
}

async function renderGraph(code: string): Promise<string> {
  let xml = code.trim()
  if (!xml.startsWith('<')) {
    const { decompress } = await import('@/utils/compress')
    xml = decompress(xml)
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  if (doc.doctype || !['mxfile', 'mxGraphModel'].includes(root.nodeName)) {
    throw new Error('Invalid Draw.io document')
  }
  const { ensureDrawioViewerLoaded } = await import('@/utils/drawio/loadDrawioViewer')
  await ensureDrawioViewerLoaded()
  const drawio = window as unknown as DrawioWindow
  const firstPage = root.querySelector(':scope > diagram')
  const pageModel = firstPage
    ? firstPage.querySelector(':scope > mxGraphModel') ?? drawio.Editor.parseDiagramNode(firstPage)
    : root
  if (pageModel?.nodeName !== 'mxGraphModel' || pageModel.ownerDocument.doctype) throw new Error('Invalid Draw.io page')

  // mxCodec indexes IDs across its document. A diagram ID or a cell on
  // another page can shadow this page's root or layer and yield a blank SVG.
  const modelDoc = document.implementation.createDocument(null, '')
  const model = modelDoc.appendChild(modelDoc.importNode(pageModel, true))

  // Decode only the graph model. The Draw.io viewer's full editing wrapper and
  // external icon proxy are deliberately outside this read-only snapshot path.
  for (const element of model.querySelectorAll('[style]')) {
    const styles = (element.getAttribute('style') ?? '').split(';').filter((part) => {
      const [key, value] = part.split('=', 2).map((word) => word.trim())
      return !/image/i.test(key) && !(key === 'shape' && value?.startsWith('stencil('))
    })
    element.setAttribute('style', styles.join(';'))
  }
  const container = document.createElement('div')
  container.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
  document.body.appendChild(container)
  let graph: DrawioGraph | undefined
  try {
    const instance: DrawioGraph = new drawio.Graph(container)
    graph = instance
    const getLabel = instance.getLabel.bind(instance)
    instance.getLabel = (cell) => {
      const label = getLabel(cell)
      return label && String(instance.getCurrentCellStyle(cell).html) === '1' ? snapshotLabel(label) : label
    }
    instance.getImageFromBundles = () => null
    instance.setEnabled(false)
    new drawio.mxCodec(modelDoc).decode(model, instance.getModel())
    return svgImage(new XMLSerializer().serializeToString(instance.getSvg()))
  } finally {
    graph?.destroy()
    container.remove()
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

async function renderOpenApi(code: string): Promise<Preview> {
  // Swagger's reference resolver can load remote documents. Render the saved
  // path and operation outline directly from YAML/JSON for historical versions.
  const { load } = await import('js-yaml')
  const spec = record(load(code))
  if (!spec.openapi && !spec.swagger) throw new Error('Invalid OpenAPI document')
  const info = record(spec.info)
  const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'])
  const operations = Object.entries(record(spec.paths)).flatMap(([path, data]) =>
    Object.entries(record(data))
      .filter(([method]) => methods.has(method))
      .map(([method, item]) => ({
        method: method.toUpperCase(),
        path,
        summary: optionalText(record(item).summary),
      })),
  )
  return {
    kind: 'openapi',
    title: optionalText(info.title) ?? 'OpenAPI document',
    version: [optionalText(info.version), `OpenAPI ${String(spec.openapi ?? spec.swagger)}`].filter(Boolean).join(' · '),
    description: optionalText(info.description),
    operations,
  }
}

async function render(type: DiagramType, code: string): Promise<Preview | null> {
  switch (type) {
    case DiagramType.Sequence: {
      const [core, { configureDiagramFonts }] = await Promise.all([
        import('@zenuml/core'), import('@/utils/fonts/configureDiagramFonts'),
      ])
      configureDiagramFonts(core.default)
      await Promise.all([core.ensureDiagramFontsLoaded(), core.ensureDiagramIconsLoaded(code)])
      return { kind: 'image', url: svgImage(core.renderToSvg(code).svg) }
    }
    case DiagramType.PlantUml: {
      const { renderPlantUmlLocally } = await import('@/utils/plantuml/engine')
      return { kind: 'image', url: svgImage(await renderPlantUmlLocally(code)) }
    }
    case DiagramType.Mermaid:
      return { kind: 'image', url: await renderMermaidImage(`macro-version-${++nextMermaidId}`, code) }
    case DiagramType.Markdown:
      return { kind: 'document', html: await renderMarkdown(code) }
    case DiagramType.Graph:
      return { kind: 'image', url: await renderGraph(code) }
    case DiagramType.AsyncApi: {
      const { renderAsyncApiOutline } = await import('@/utils/asyncapi/renderAsyncApiOutline')
      const staging = document.createElement('div')
      renderAsyncApiOutline(staging, code)
      return { kind: 'document', html: staging.innerHTML }
    }
    case DiagramType.OpenApi:
      return renderOpenApi(code)
    default:
      return null
  }
}

watch([() => props.diagram.diagramType, source], async ([type, code], _previous, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  preview.value = null
  fitScale.value = 1
  if (!code.trim()) {
    message.value = 'This version has no diagram content.'
    return
  }
  message.value = 'Rendering version…'
  try {
    const result = await render(type, code)
    if (!active) return
    preview.value = result
    message.value = result ? '' : 'Diagram preview is unavailable for this version. Open Code to view its source.'
  } catch {
    if (active) message.value = failureMessage
  }
}, { immediate: true })
</script>

<style scoped>
.version-diagram {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: white;
}

.canvas {
  flex: none;
  margin: auto;
  padding: 24px;
}

.drawing {
  width: max-content;
}

.drawing > img {
  display: block;
  max-width: none;
}

.document {
  width: min(640px, 70vw);
  overflow-wrap: anywhere;
}

.document :deep(img) {
  max-width: 100%;
}

.document :deep(pre) {
  overflow: auto;
}

.operations {
  padding: 0;
  list-style: none;
}

.operations li {
  display: flex;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--ds-border, #dfe1e6);
}

.operations strong {
  min-width: 60px;
}

.message {
  margin: auto;
  padding: 24px;
  color: var(--ds-text-subtle, #44546f);
}
</style>
<style scoped src="../markdownDocument.css"></style>
