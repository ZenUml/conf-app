// Temporary Storybook story for multipage.mjs; copy to src/components/Viewer/ to run it.
import type { App } from 'vue'
import { onMounted, ref } from 'vue'
import { setup } from '@storybook/vue3-vite'
import ForgeGraphViewer from './ForgeGraphViewer.vue'
import store from '@/model/store2'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { DataSource, DiagramType } from '@/model/Diagram/Diagram'
import { ensureDrawioViewerLoaded } from '@/utils/drawio/loadDrawioViewer'

setup((app: App) => app.use(store))

// Synthetic two-page graph: each page is wide, so it opens scaled down.
const box = (id: string, value: string, x: number, fill: string, link = '') => link
  ? `<UserObject id="${id}" label="${value}" link="${link}"><mxCell style="rounded=1;whiteSpace=wrap;html=1;fontSize=36;fillColor=${fill};" vertex="1" parent="1"><mxGeometry x="${x}" y="80" width="420" height="140" as="geometry"/></mxCell></UserObject>`
  : `<mxCell id="${id}" value="${value}" style="rounded=1;whiteSpace=wrap;html=1;fontSize=36;fillColor=${fill};" vertex="1" parent="1"><mxGeometry x="${x}" y="80" width="420" height="140" as="geometry"/></mxCell>`
const page = (id: string, cells: string) => `<diagram id="${id}" name="${id}"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel></diagram>`
const XML = `<mxfile>${page('p1', box('a', 'PAGE 1 LEFT', 40, '#dbeafe') + box('b', 'Go to page 2', 920, '#fef3c7', 'data:page/id,p2') + box('e', 'PAGE 1 RIGHT', 1800, '#dbeafe'))}${page('p2', box('c', 'PAGE 2 LEFT', 40, '#dcfce7') + box('d', 'PAGE 2 RIGHT', 2400, '#dcfce7'))}</mxfile>`

export default { title: 'Evidence/Pages', component: ForgeGraphViewer }

export const Pages = {
  render: () => ({
    components: { ForgeGraphViewer },
    setup() {
      const ready = ref(false)
      onMounted(async () => {
        forgeGlobal.forgeContext = { accountId: 'storybook-user', extension: { content: { id: 'storybook-content' }, config: {}, modal: { macroMode: 'fullscreen' } } } as any
        globals.apWrapper.isDisplayMode = () => true
        globals.apWrapper.initializeContext = async () => undefined
        store.commit('updateDiagramType', DiagramType.Graph)
        store.commit('updateTitle', 'Two-page Graph')
        Object.assign((store.state as any).diagram, { graphXml: XML, source: DataSource.CustomContent, id: 'storybook-content', isNew: false })
        await ensureDrawioViewerLoaded()
        ready.value = true
      })
      return { ready, XML }
    },
    template: '<div style="width:900px;margin:0 auto;background:#fff"><ForgeGraphViewer v-if="ready" :graph-xml="XML" /></div>',
  }),
}
