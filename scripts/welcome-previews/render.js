import { createApp } from 'vue'
import { renderMermaid } from '../../src/utils/mermaid/renderMermaid'
import { ensureDrawioViewerLoaded } from '../../src/utils/drawio/loadDrawioViewer'
import GalleryApi from '../../src/features/liteWelcome/GalleryApi.vue'
import flow from '../../src/features/liteWelcome/previews/checkout.mmd?raw'
import architecture from '../../src/features/liteWelcome/previews/storefront.drawio?raw'

await document.fonts.load('16px Plex')
document.querySelector('#flow').innerHTML = (await renderMermaid('checkout', flow)).svg
await ensureDrawioViewerLoaded()
const xml = new DOMParser().parseFromString(architecture, 'application/xml')
const viewer = new window.GraphViewer(document.querySelector('#architecture'), xml.documentElement, {
  'auto-fit': false, border: 4, lightbox: false,
})
if (!viewer.graph) throw new Error('GraphViewer did not load the storefront diagram')
createApp(GalleryApi).mount('#api')
