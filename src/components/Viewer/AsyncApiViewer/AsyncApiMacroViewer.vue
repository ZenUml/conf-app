<!--
  AsyncAPI macro viewer wrapper. Renders inside GenericViewer so it
  inherits the host's title bar (Edit / Fullscreen), export-PNG button,
  versions, copy-link, etc. The actual spec rendering is delegated to
  @asyncapi/react-component via a React root mounted into a slot div.
-->
<template>
  <generic-viewer :wide="true" :hideHeader="hideHeader" :hideEdit="hideEdit">
    <div ref="reactRoot" class="asyncapi-react-root"></div>
  </generic-viewer>
</template>

<script lang="ts">
import { defineComponent, markRaw, PropType } from 'vue'
import React from 'react'
import store from '@/model/store2'
import { createRoot, type Root } from 'react-dom/client'
import GenericViewer from '@/components/Viewer/GenericViewer.vue'
import AsyncApiReactView from '@/components/Viewer/AsyncApiViewer/AsyncApiViewer'
import { Diagram, DiagramType } from '@/model/Diagram/Diagram'
import { trackRenderTime } from '@/utils/analytics/trackRenderTime'
import { viewContentState } from '@/utils/analytics/contentState'
import { reportContentPainted } from '@/utils/fullscreenReady'

export default defineComponent({
  name: 'AsyncApiMacroViewer',
  components: { GenericViewer },
  props: {
    doc: { type: Object as PropType<Diagram | null>, default: null },
    hideHeader: { type: Boolean, default: false },
    // Embed macro path: suppress the GenericViewer Edit pencil. An embed is a
    // reference — its content is edited at the source doc, and re-targeting
    // which doc is embedded is a page-editor operation.
    hideEdit: { type: Boolean, default: false },
    // Propagated from forge-asyncapi-viewer when getCustomContentByIdV2
    // fails (404, type-filtered, etc.) — surfaces a real error in the
    // viewer instead of the misleading "no saved spec yet" empty state.
    loadError: { type: String, default: undefined },
  },
  data() {
    return {
      // React 18 root handle for the mounted AsyncAPI view; markRaw'd so Vue
      // never makes the root reactive. Unmounted in beforeUnmount.
      reactRenderer: null as Root | null,
      renderReported: false,
      paintObserver: null as ResizeObserver | null,
    }
  },
  mounted() {
    this.render()
    this.watchFirstPaint()
  },
  beforeUnmount() {
    this.paintObserver?.disconnect()
    this.reactRenderer?.unmount()
    this.reactRenderer = null
  },
  computed: {
    // A version restore replaces the store document without remounting this
    // viewer. Never pick up a different macro's document from the store.
    activeDoc(): Diagram | null {
      const published = store.state.diagram
      return this.doc?.id && published?.id === this.doc.id ? published : this.doc
    },
  },
  watch: {
    activeDoc: {
      handler() {
        this.render()
      },
      deep: true,
    },
  },
  methods: {
    render() {
      const root = this.$refs.reactRoot as HTMLElement | undefined
      if (!root) return
      this.reactRenderer ??= markRaw(createRoot(root))
      const spec = this.activeDoc?.code
      this.reactRenderer.render(
        React.createElement(AsyncApiReactView, { spec, loadError: this.loadError }),
      )
      this.reportRenderOnce()
    },
    // The library has no "drawn" callback and draws nothing until it has parsed
    // the spec, so the first height is the first paint.
    watchFirstPaint() {
      const root = this.$refs.reactRoot as HTMLElement | undefined
      if (!root || typeof ResizeObserver === 'undefined') return
      this.paintObserver = markRaw(new ResizeObserver(() => {
        if (!root.getBoundingClientRect().height) return
        this.paintObserver?.disconnect()
        reportContentPainted(root, 'asyncapi')
      }))
      this.paintObserver.observe(root)
    },
    reportRenderOnce() {
      if (this.renderReported) return
      if (!this.doc && !this.loadError) return
      this.renderReported = true
      // @asyncapi/react-component renders asynchronously internally — this
      // measures time-to-content, not time-to-full-paint. Same approximation
      // as OpenApiViewer's trackRenderTime call.
      trackRenderTime(
        'asyncapi', store.getters.isDisplayMode, 'live_render', 'none',
        // A string loadError means the body never arrived — no verdict then.
        this.loadError ? undefined : viewContentState(this.doc, DiagramType.AsyncApi),
      )
    },
  },
})
</script>

<style scoped>
.asyncapi-react-root {
  width: 100%;
}
</style>
