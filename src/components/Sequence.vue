<template>
  <DiagramTransformViewport
    ref="viewport"
    macro-type="sequence"
    label="Sequence"
    content-selector=".zenuml > div"
    :size-to-content="autoResize"
  >
    <div ref="zenuml" class="resize-target"></div>
    <!-- Prototype: step-by-step playback, Fullscreen viewer only. It teleports
         its controls to <body> and only sets data attributes on core's DOM. -->
    <SequencePlayback v-if="showPlayback" :get-root="playbackRoot" :code="code" />
  </DiagramTransformViewport>
</template>

<script>
// Import ZenUml dynamically instead of statically
import { reportDiagramReady } from '@/utils/fullscreenReady';
// import ZenUml from "@zenuml/core";
import EventBus from "@/EventBus";
import { DiagramType } from "@/model/Diagram/Diagram";
import { trackEvent } from "@/utils/window";
import globals from "@/model/globals";
import DiagramTransformViewport from "./Viewer/DiagramTransformViewport.vue";
import SequencePlayback from "./SequencePlayback.vue";
import { trackRenderTime } from "@/utils/analytics/trackRenderTime";
import { viewContentState } from "@/utils/analytics/contentState";
import { trackViewerRenderCrash } from "@/utils/analytics/trackViewerRenderCrash";
import * as renderPerf from "@/utils/analytics/renderPerf";
import { configureDiagramFonts } from "@/utils/fonts/configureDiagramFonts";
import { detectDiagramFontState, setDiagramFontState } from "@/utils/fonts/diagramFontState";

// Create a promise to load ZenUml only when needed
const loadZenUml = () => import("@zenuml/core").then(module => module.default);

let zenuml;
const getThemeStorageKey = (id) => {
  if (id === "global") {
    return `${location.hostname}-zenuml-conf-theme`;
  }
  return id
    ? `${location.hostname}-${id}-zenuml-conf-theme`
    : `${location.hostname}-preserve-zenuml-conf-theme`;
};
export default {
  name: "Sequence",
  components: { DiagramTransformViewport, SequencePlayback },
  props: {
    // True on the page viewer, where the box has to take the scaled diagram's
    // height because the Forge macro iframe is sized by its content. False in
    // fullscreen and the editor, whose pane already has a height. It no longer
    // decides WHETHER the diagram is scaled -- every surface fits and zooms now.
    autoResize: {
      type: Boolean,
      default: false
    },
    // Byline activation preview: when true, the render omits the ZenUML
    // onContentChange hook. Without this, clicking a participant name fires
    // updateCode → EventBus 'updateContent' → forgeIndex saveToPlatform
    // (no permission check on that path), so a "nothing has been saved"
    // preview would silently create custom content. Mermaid/PlantUml have no
    // such write-back seam and need no equivalent flag.
    readOnly: {
      type: Boolean,
      default: false
    },
    // Prototype switch for step-by-step playback. null = on in the Fullscreen
    // viewer only; true/false forces it (Storybook, tests).
    playback: {
      type: Boolean,
      default: null
    }
  },
  computed: {
    showPlayback() {
      if (this.playback !== null) return this.playback;
      return this.isDisplayMode && !this.readOnly
        && window.forgeGlobal?.forgeContext?.extension?.modal?.macroMode === 'fullscreen';
    },
    code() {
      return (
        this.$store.state.diagram.diagramType === DiagramType.Sequence &&
        this.$store.state.diagram.code
      );
    },
    isDisplayMode() {
      return this.$store.getters.isDisplayMode;
    },
  },
  async mounted() {
    try {
      // Load ZenUml dynamically. Core's own `data:` font load is refused by
      // the Forge CSP, so point it at our hosted font files first. Core awaits
      // the font inside render() and clears its width cache on arrival, so no
      // explicit wait is needed here.
      const ZenUml = await loadZenUml();
      // 2026-09-01 replay (v2026.08.310610-lite): the user picked a Mermaid
      // starter template while this chunk was still loading, unmounting
      // Sequence before `await loadZenUml()` resolved. `new ZenUml(...)` then
      // ran against a null $refs.zenuml, React's createRoot threw error #299
      // ("Target container is not a DOM element"), and viewer_load_failed
      // fired for a macro the user had already switched away from. Bail out
      // silently instead of constructing/rendering/tracking anything.
      if (this._unmountedDuringLoad || !this.$refs["zenuml"]) {
        return;
      }
      configureDiagramFonts(ZenUml);
      zenuml = new ZenUml(this.$refs["zenuml"]);
      // Phase 0b: render_ms for the initial mount render (recorded once).
      await renderPerf.time('render', () => this.render());
      setDiagramFontState(detectDiagramFontState());
      trackRenderTime(
        'sequence', this.isDisplayMode, 'live_render', 'none',
        viewContentState(this.$store.state.diagram, DiagramType.Sequence),
      );
      // The awaits above can span seconds (cold ZenUML chunk + render). If the
      // user switched diagram type meanwhile, emitting the sequence `code`
      // with the NEW store diagramType would upload a mislabeled attachment
      // (and for plantuml, fire a doomed PlantUML-server PNG fetch). The
      // component mounted for the new type emits its own diagramLoaded.
      if (this.$store.state.diagram.diagramType === DiagramType.Sequence) {
        EventBus.$emit(
          "diagramLoaded",
          this.$store.state.diagram.code,
          DiagramType.Sequence
        );
      }
    } catch (error) {
      console.error("Error loading ZenUML Core:", error);
      // reliability-audit-2026-08-06 §3/§12.1: this catch used to be
      // console.error-only — a chunk-load or zenuml.render() exception here
      // produced a blank macro with zero Mixpanel signal on either side.
      trackViewerRenderCrash('sequence', this.isDisplayMode, error);
    }
  },
  beforeUnmount() {
    // Flip a flag rather than relying solely on `this.$refs["zenuml"]` being
    // null after unmount — belt-and-braces for the guard in `mounted()`
    // above (see the 2026-09-01 replay comment there).
    this._unmountedDuringLoad = true;
    this._readyObserver?.disconnect();
  },
  methods: {
    playbackRoot() {
      return this.$refs.zenuml?.querySelector('.sequence-diagram') ?? null;
    },
    async render() {
      if (!zenuml) {
        console.warn("ZenUML instance not initialized yet");
        return;
      }

      const id = this.$store.state.diagram.id;
      const globalTheme = localStorage.getItem(getThemeStorageKey("global"));
      const scopeTheme = id
        ? localStorage.getItem(getThemeStorageKey(id))
        : sessionStorage.getItem(getThemeStorageKey());
      const renderedCode = this.$store.state.diagram.code;
      await zenuml.render(renderedCode, {
        // stickyOffset is used only at view mode or edit when the iframe scroll out of the viewport
        // In fullscreen viewer or editor mode, the iFrame element is not scrollable, so we don't need to offset.
        // Note when the iframe is not scrollable, the stickyOffset does not have any effect.
        theme: scopeTheme || globalTheme || "theme-default",
        enableScopedTheming: Boolean(scopeTheme),
        stickyOffset: false,  // disable sticky offset, the effect is not optimal
        // readOnly preview (byline activation) must not write back — see the prop doc.
        ...(this.readOnly ? {} : { onContentChange: this.updateCode }),
        onThemeChange: ({ theme, scoped }) => {
          if (!scoped) {
            trackEvent("set_theme_global", "click", DiagramType.Sequence);
            localStorage.setItem(getThemeStorageKey("global"), theme);
            localStorage.setItem(getThemeStorageKey(id), "");
            return;
          }
          trackEvent("set_theme_scoped", "click", DiagramType.Sequence);
          // there will not be an id when the diagram is just created
          if (id) {
            localStorage.setItem(getThemeStorageKey(id), theme);
          } else {
            sessionStorage.setItem(getThemeStorageKey(), theme);
          }
        },
        onEventEmit: (event,data) =>{
          if(event === 'trackEvent'){
            trackEvent(data.label, data.action, data.category);
          }
        }
      });
      this._readyObserver?.disconnect();
      if (!this._unmountedDuringLoad && renderedCode?.trim() && this.code === renderedCode
        && (await zenuml.parse(renderedCode)).pass) {
        // Core may debounce a later render. Wait for real diagram DOM, not render()'s promise alone.
        const report = () => {
          if (this._unmountedDuringLoad || this.code !== renderedCode) return;
          const diagram = this.$refs.zenuml?.querySelector('.sequence-diagram');
          if (!diagram?.querySelector('.participant')) return;
          this._readyObserver?.disconnect();
          reportDiagramReady(diagram, 'sequence', renderedCode);
        };
        this._readyObserver = new MutationObserver(report);
        this._readyObserver.observe(this.$refs.zenuml, { childList: true, subtree: true });
        report();
      }
      // ZenUML moves creation participants in its own $nextTick, so the DOM is
      // not final when render() resolves; measuring immediately reads a stale
      // width. ViewResizer used a 10ms setTimeout for the same reason.
      setTimeout(() => this.$refs.viewport?.layout(), 10);
    },
    updateCode(newCode) {
      this.$store.dispatch("updateCode2", newCode);
      EventBus.$emit("updateContent", this.$store.state.diagram);
    }
  },
  watch: {
    // watch in general is not a good idea, but it seems that this is the only native way to trigger reactivity.
    // another way would be use the https://www.npmjs.com/package/vue-async-computed
    async code() {
      if (!this.code) return;
      try {
        await this.render();
      } catch (error) {
        // reliability-audit-2026-08-06 §3/§12.1: this re-render path (every
        // content update after the first mount) previously had no try/catch
        // at all — a zenuml.render() exception here was an unhandled promise
        // rejection with zero telemetry of any kind.
        console.error("Error re-rendering ZenUML:", error);
        trackViewerRenderCrash('sequence', this.isDisplayMode, error);
      }
    },
  },
};
</script>

<style>
/* Inherited from ViewResizer, which this component's viewport replaced. Only the
   positioning context is still load-bearing here: the transform and its origin
   are applied to `.zenuml > div` by DiagramTransformViewport, not to this
   wrapper. */
.resize-target {
  position: relative;
}

#headlessui-portal-root {
  position: relative;
  z-index: 11;
}

.zenuml {
  overflow: hidden;
}
</style>
