import { createApp } from 'vue'
import { renderMermaid } from '../../src/utils/mermaid/renderMermaid'
import { ensureDrawioViewerLoaded } from '../../src/utils/drawio/loadDrawioViewer'
import GalleryApi from '../../src/features/liteWelcome/GalleryApi.vue'
import shipping from '../../src/features/liteWelcome/examples/shipping.mmd?raw'
import architecture from '../../src/features/liteWelcome/store.drawio?raw'

// Use the gallery sources and colors. Tighten vertical spacing for the 420:118 frame.
const flow = shipping.replace('system-ui, sans-serif', 'Plex')
  .replace('nodeSpacing: 42', 'nodeSpacing: 16')
  .replace('pack(Pack order) --> ', '').replace('  wait -. Restock .-> stock', '')
await document.fonts.load('16px Plex')
document.querySelector('#flow').innerHTML = (await renderMermaid('checkout', flow)).svg
await ensureDrawioViewerLoaded()
const xml = new DOMParser().parseFromString(architecture, 'application/xml')
for (const node of xml.querySelectorAll('mxCell[vertex], mxCell[edge]')) {
  node.setAttribute('style', node.getAttribute('style') + 'fontFamily=Plex;')
  if (!node.hasAttribute('vertex')) continue
  const box = node.querySelector('mxGeometry')
  const center = +box.getAttribute('y') + +box.getAttribute('height') / 2
  const height = node.getAttribute('style').includes('cylinder') ? 60 : 42
  box.setAttribute('y', String(center * 0.65 - height / 2))
  box.setAttribute('height', String(height))
}
const viewer = new window.GraphViewer(document.querySelector('#architecture'), xml.documentElement, {
  'auto-fit': false, border: 4, lightbox: false,
})
if (!viewer.graph) throw new Error('GraphViewer did not load the storefront diagram')
createApp(GalleryApi).mount('#api')
