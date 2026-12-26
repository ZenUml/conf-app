import { createApp } from 'vue';
import Mermaid from '@/components/Mermaid.vue';
import { DiagramType } from '@/model/Diagram/Diagram';
import store from '@/model/store2';
import { MERMAID_CONFIG } from '@/utils/mermaid/mermaidConfig';

/** The production component: loadMermaid() fetches vendor/mermaid (the esm.min build). */
function mountViewer(code: string): void {
  store.commit('updateDiagramType', DiagramType.Mermaid);
  store.commit('updateMermaidCode', code);
  createApp(Mermaid).use(store).mount('#app');
}

/** `import 'mermaid'`: the mermaid.core build, which the MCP app and Storybook use. */
async function renderCore(code: string): Promise<void> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize(MERMAID_CONFIG);
  const { svg } = await mermaid.render('core-build', code);
  document.querySelector('#app')!.innerHTML = svg;
}

Object.assign(window, { mermaidHost: { mountViewer, renderCore } });
