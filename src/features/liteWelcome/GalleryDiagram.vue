<template>
  <div ref="frame" class="drawing" role="img" :aria-label="galleryTitles[card]">
    <span v-if="loading" class="loading">Loading diagram…</span>
    <div v-if="!failed" ref="canvas" class="canvas" :class="examples[card].renderer" aria-hidden="true" inert></div>
    <span v-else>Could not load this diagram.</span>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { examples } from './galleryExamples'
import { galleryTitles, type GalleryCard } from './events'

const props = defineProps<{ card: GalleryCard }>()
const frame = ref<HTMLElement>()
const canvas = ref<HTMLElement>()
const failed = ref(false)
const loading = ref(true)
const id = `gallery-${useId()}`
let observer: ResizeObserver | undefined
let destroyGraph: (() => void) | undefined

// The macro shells own a single document and emit save and analytics events.
// Mount only their rendering engines, with bundled inputs and no edit callbacks.
onMounted(async () => {
  const { renderer, source } = examples[props.card]
  const host = canvas.value!
  const box = frame.value!
  try {
    if (renderer === 'mermaid') {
      const { renderMermaid } = await import('@/utils/mermaid/renderMermaid')
      const { svg } = await renderMermaid(id, source)
      if (!canvas.value) return
      host.innerHTML = svg
      return
    }

    if (renderer === 'drawio') {
      const { ensureDrawioViewerLoaded } = await import('@/utils/drawio/loadDrawioViewer')
      await ensureDrawioViewerLoaded()
      if (!canvas.value) return
      const xml = new DOMParser().parseFromString(source, 'application/xml')
      const container = document.createElement('div')
      host.appendChild(container)
      const viewer = new window.GraphViewer(container, xml.documentElement, {
        'auto-fit': false, border: 10, lightbox: false,
      })
      destroyGraph = () => viewer.graph?.destroy()
    } else {
      const [{ default: ZenUml }, { configureDiagramFonts }] = await Promise.all([
        import('@zenuml/core'), import('@/utils/fonts/configureDiagramFonts'),
      ])
      if (!canvas.value) return
      configureDiagramFonts(ZenUml)
      const sequence = new ZenUml(host)
      await sequence.render(source, { theme: 'theme-purple', stickyOffset: false })
      if (!canvas.value) return
    }

    // Both engines lay out at natural size. Moving the same canvas into the
    // dialog changes the available space, not the diagram or its source.
    observer = new ResizeObserver(() => {
      if (!host.offsetWidth || !host.offsetHeight) return
      const scale = Math.min(box.clientWidth / host.offsetWidth, box.clientHeight / host.offsetHeight)
      host.style.transform = `scale(${scale})`
    })
    observer.observe(box)
    observer.observe(host)
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => {
  observer?.disconnect()
  destroyGraph?.()
})
</script>

<style scoped>
.drawing { width: 100%; height: 100%; display: grid; place-items: center; grid-template: 100% / 100%; overflow: hidden; }
.loading, .canvas { grid-area: 1 / 1; }
.loading { font-size: 14px; color: #44546f; }
.canvas { width: max-content; pointer-events: none; }
/* GraphViewer needs a non-zero parent width before it can measure the XML. */
.drawio { min-width: 540px; }
.mermaid { width: 100%; height: 100%; }
.mermaid > :deep(svg) { width: 100%; height: 100%; max-width: none !important; }
</style>
