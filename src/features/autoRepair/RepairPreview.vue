<template>
  <DiagramTransformViewport v-if="type === DiagramType.Sequence" ref="transform" macro-type="sequence" label="Sequence" content-selector=".zenuml > div" center-on-fit>
    <div ref="host" class="repair-sequence" />
  </DiagramTransformViewport>
  <div v-else-if="type === DiagramType.OpenApi" ref="host" class="repair-openapi" />
  <DiagramViewport v-else ref="viewport" :macro-type="type" :label="type" :html="svg" />
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { DiagramType } from '@/model/Diagram/Diagram';
import DiagramViewport from '@/components/Viewer/DiagramViewport.vue';
import DiagramTransformViewport from '@/components/Viewer/DiagramTransformViewport.vue';
import { configureDiagramFonts } from '@/utils/fonts/configureDiagramFonts';
import uuid from '@/utils/uuid';

const props = defineProps<{ code: string; type: DiagramType }>();
const emit = defineEmits<{ ready: []; failed: [] }>();
const host = ref<HTMLElement>();
const viewport = ref<any>();
const transform = ref<any>();
const svg = ref('');
let disposed = false;
let core: any;
let swaggerRoot: HTMLElement | null = null;
const abort = new AbortController();

// Use the existing rendering engines and viewports without mounting a second
// document/store or emitting diagramLoaded/updateContent. A candidate preview
// must never write drafts, save content, or alter the source editor's errors.
onMounted(async () => {
  try {
    if (props.type === DiagramType.Sequence) {
      const ZenUml = (await import('@zenuml/core')).default;
      if (disposed || !host.value) return;
      configureDiagramFonts(ZenUml);
      core = new ZenUml(host.value);
      await core.render(props.code, { theme: 'theme-default', stickyOffset: false });
      if (disposed) return;
      // Core can debounce DOM creation after render() resolves.
      await new Promise<void>((resolve, reject) => {
        const finish = () => {
          if (!host.value?.querySelector('.sequence-diagram .participant')) return;
          cleanup(); resolve();
        };
        const observer = new MutationObserver(finish);
        const timer = setTimeout(() => { cleanup(); reject(new Error('preview timeout')); }, 15_000);
        const cancelled = () => { cleanup(); reject(new Error('cancelled')); };
        const cleanup = () => { observer.disconnect(); clearTimeout(timer); abort.signal.removeEventListener('abort', cancelled); };
        observer.observe(host.value!, { childList: true, subtree: true });
        abort.signal.addEventListener('abort', cancelled, { once: true });
        finish();
      });
      // As in Sequence.vue, fit the entire Core wrapper after participants settle.
      // The inner .sequence-diagram excludes margins and the outer frame.
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (disposed) return;
      await transform.value?.layout();
    } else if (props.type === DiagramType.Mermaid) {
      const { renderMermaid } = await import('@/utils/mermaid/renderMermaid');
      const result = await renderMermaid('repair-' + uuid(), props.code);
      if (disposed) return;
      svg.value = result.svg;
      await nextTick(); await viewport.value?.attach();
    } else if (props.type === DiagramType.PlantUml) {
      const { plantUmlRenderer } = await import('@/utils/plantuml/renderer');
      let rendered: string | undefined;
      if (await plantUmlRenderer() === 'local') {
        try { rendered = await (await import('@/utils/plantuml/engine')).renderPlantUmlLocally(props.code); }
        catch { /* Match the existing renderer's server fallback. */ }
      }
      if (!rendered) {
        const { plantumlEncode } = await import('@/utils/plantuml/encode');
        const response = await fetch('https://www.plantuml.com/plantuml/svg/' + plantumlEncode(props.code), { signal: abort.signal });
        if (!response.ok) throw new Error('preview failed');
        rendered = await response.text();
      }
      if (disposed) return;
      svg.value = (await import('@/utils/plantuml/normalizeSvg')).normalizePlantUmlSvg(rendered);
      await nextTick(); await viewport.value?.attach();
    } else if (props.type === DiagramType.OpenApi) {
      const [{ default: SwaggerUI }, yaml] = await Promise.all([import('swagger-ui'), import('js-yaml')]);
      if (disposed || !host.value) return;
      await import('swagger-ui/dist/swagger-ui.css');
      swaggerRoot = host.value;
      await new Promise<void>((resolve) => SwaggerUI({ domNode: host.value, spec: yaml.load(props.code) as object,
        supportedSubmitMethods: [], validatorUrl: null, onComplete: resolve }));
    }
    if (!disposed) emit('ready');
  } catch { if (!disposed) emit('failed'); }
});
onBeforeUnmount(() => { disposed = true; abort.abort(); core?.destroy?.(); swaggerRoot?.replaceChildren(); });
</script>
<style scoped>
.repair-sequence { position: relative; }
.repair-sequence :deep(.zenuml) { overflow: visible; }
.repair-openapi { height: 100%; overflow: auto; padding: 16px; }
</style>
