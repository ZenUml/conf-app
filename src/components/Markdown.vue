<template>
  <div ref="documentRoot" class="markdown-document" :aria-busy="rendering" :data-markdown-source-hash="renderedHash">
    <p v-if="!source" class="markdown-empty">Paste Markdown here, including Mermaid code blocks, to preview your document.</p>
    <p v-else-if="error" role="alert">Could not render this document. Your source is preserved.</p>
    <article v-else v-html="html" />
  </div>
</template>

<script setup lang="ts">
import { reportDiagramReady } from '@/utils/fullscreenReady';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { renderMarkdown } from '@/utils/markdown/renderMarkdown';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { trackRenderTime } from '@/utils/analytics/trackRenderTime';
import { isLoadedEmptyBody, viewContentState } from '@/utils/analytics/contentState';
import { DiagramType } from '@/model/Diagram/Diagram';
import { hasLayout, awaitLayout } from '@/utils/renderGate/documentLayout';
import EventBus from '@/EventBus';
import md5 from 'md5';

const documentRoot = ref<HTMLElement | null>(null);
const store = useStore();
const source = computed(() => store.state.diagram.markdownCode ?? '');
const html = ref('');
const renderedHash = ref('');
const error = ref(false);
const rendering = ref(false);
let revision = 0;
let firstRun = true;
let timer: ReturnType<typeof setTimeout>;
watch(source, (code: string) => {
  const current = ++revision;
  clearTimeout(timer);
  error.value = false;
  renderedHash.value = '';
  rendering.value = !!code;
  const initial = firstRun;
  firstRun = false;
  if (!code) {
    html.value = '';
    renderedHash.value = md5('');
    nextTick(() => {
      if (current !== revision) return;
      // #113: an empty body is the wipe signal. Report the view with the
      // verdict, without rendering. Only the body this mount opened with: a
      // user clearing the editor later is an edit, not a wipe. A document that
      // never loaded has no verdict (isLoadedEmptyBody) and stays silent.
      if (initial && isLoadedEmptyBody(store.state.diagram, DiagramType.Markdown)) {
        trackRenderTime('markdown', store.getters.isDisplayMode, 'live_render', 'none', 'empty');
      }
      EventBus.$emit('diagramLoaded', '', DiagramType.Markdown);
    });
    return;
  }
  timer = setTimeout(async () => {
    const properties = {
      feature_area: 'content' as const,
      surface: store.getters.isDisplayMode ? 'viewer' as const : 'editor' as const,
      macro_type: 'markdown' as const,
      source_length: code.length,
    };
    trackAnalyticsEvent('markdown_render_requested', properties);
    try {
      if (!hasLayout()) await awaitLayout();
      if (current !== revision) return;
      const result = await renderMarkdown(code);
      if (current !== revision) return;
      html.value = result.html;
      renderedHash.value = md5(code);
      trackAnalyticsEvent(result.failedBlocks ? 'markdown_render_failed' : 'markdown_render_succeeded', {
        ...properties,
        markdown_mermaid_blocks: result.mermaidBlocks,
        markdown_failed_blocks: result.failedBlocks,
      });
      await nextTick();
      trackRenderTime(
        'markdown', store.getters.isDisplayMode, 'live_render', 'none',
        viewContentState(store.state.diagram, DiagramType.Markdown),
      );
      EventBus.$emit('diagramLoaded', code, DiagramType.Markdown);
      if (code.trim() && result.failedBlocks === 0) {
        reportDiagramReady(documentRoot.value, 'markdown', code);
      }
    } catch {
      if (current !== revision) return;
      error.value = true;
      trackAnalyticsEvent('markdown_render_failed', properties);
    } finally {
      if (current === revision) rendering.value = false;
    }
  }, 250);
}, { immediate: true });
onBeforeUnmount(() => { revision++; clearTimeout(timer); });
</script>

<style scoped>
.markdown-document { width: 100%; min-width: 0; padding: 24px; background: #fff; color: #172b4d; text-align: left; overflow-wrap: anywhere; }
.markdown-empty { color: #6b7280; padding: 32px 0; }
</style>
<style scoped src="./markdownDocument.css"></style>
