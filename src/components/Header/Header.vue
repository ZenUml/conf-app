<template>
  <header class="toolbar header items-center"
    :class="openApi ? 'openapi-toolbar border-b border-gray-800 px-2 pt-1 flex justify-between w-full'
      : 'bg-[#F1F3F4] px-6 grid gap-3 relative z-10 h-12'">
    <div class="document-info min-w-0" :class="openApi ? 'flex-1 max-w-2xl mr-2' : 'flex flex-col items-start'">
      <OpenApiTitle v-if="openApi" ref="titleInput" />
      <DiagramTitleInput v-else ref="titleInput" class="document-title" />
      <DocumentChanges ref="changes" :baseline="reviewBaseline" :diagram="reviewDiagram"
        :is-new="reviewNew" :saving="isSaving" :pending-sync="pendingSync"
        :draft-ready="draftReady" :restore="restoreChanges" />
    </div>
    <div v-if="!openApi" class="notch">
      <TabSwitcher
        v-model="diagramType"
        :options="diagramOptions"
      />
    </div>
    <div class="editor-header-actions flex items-center gap-3 shrink-0 ml-auto">
      <button
        v-if="aiChatAvailable"
        class="flex items-center gap-1.5 px-2.5 py-1 h-7 text-sm font-medium rounded-md transition-colors duration-200"
        :class="
          aiChatOpen
            ? 'bg-violet-100 text-violet-800'
            : 'text-gray-500 hover:bg-violet-50 hover:text-violet-700'
        "
        data-testid="ai-chat-toggle"
        aria-label="AI Chat"
        title="AI Chat"
        @click="$emit('toggle-ai-chat')"
      >
        <SparklesIcon class="w-4 h-4" />
        <span class="editor-action-label">AI Chat</span>
      </button>
      <button v-if="!openApi && diagramType !== DiagramType.Markdown" aria-label="Templates" title="Templates" class="flex items-center gap-1.5 px-2.5 py-1 h-7 text-gray-500 text-sm font-medium rounded-md hover:text-gray-700 hover:bg-gray-100 transition-colors duration-200"
        @click="openTemplateGallery()">
        <LightBulbIcon class="w-4 h-4" />
        <span class="editor-action-label">Templates</span>
      </button>
      <button aria-label="Help" title="Help" class="flex items-center gap-1.5 px-2.5 py-1 h-7 text-gray-500 text-sm font-medium rounded-md hover:text-gray-700 hover:bg-gray-100 transition-colors duration-200"
        @click="helpClick">
        <QuestionMarkCircleIcon class="w-4 h-4" />
        <span class="editor-action-label">Help</span>
      </button>
      <div class="h-5 w-px bg-gray-300"></div>
      <div class="relative group/save">
        <publish-button
          :saveAndExit="saveAndExit"
          :disabled="isPublishDisabled"
          :loading="isSaving" />
        <div class="absolute top-full right-0 pt-2 pointer-events-none opacity-0 transition-opacity duration-150"
          :class="isPublishDisabled ? 'group-hover/save:opacity-100' : ''">
          <div class="shadow-lg px-3 py-2 bg-gray-900 text-white text-xs rounded-md max-w-xs w-max">
            {{ publishDisabledHint }}
          </div>
        </div>
      </div>
    </div>
  </header>
  <!-- F04 (ADR-0013 E2): Publish is refused here, so say so when the editor
       opens instead of only on Publish hover, and say the work is not lost. -->
  <div v-if="publishBlockNote" class="publish-block-note" role="status" data-testid="publish-block-note">
    {{ publishBlockNote }} Your changes are kept in this browser.
  </div>
  <TemplateGallery v-if="!openApi"
    :visible="isTemplateGalleryOpen"
    :diagram-type="diagramType"
    @close="closeTemplateGallery"
    @select="applyTemplate"
  />
</template>

<script>
import { mapMutations } from "vuex";
import PublishButton from "@/components/PublishButton.vue";
import TabSwitcher from "@/components/TabSwitcher/TabSwitcher.vue";
import { setupCloseGuard } from "@/utils/closeGuard";
import { registerEditorCloseTracking } from "@/utils/analytics/editorCloseOutcome";
import { makeDebouncedDraftSaver, loadDraft, clearDraft, primeCloudId, getCachedCloudId, getCachedSavedVersionUpdatedAt, saveDraftSync, decideDraftOnOpen, isDraftNewerThanSaved, setDraftBaseVersion, setLocalFirstDraftRules, onDraftWriteFailed, resetDraftWriteFailureNotice, clearDraftSync, draftContentSignature, sameDraftText, newDraftScope, flushDraftForSaveFailure } from "@/utils/draftStore";
import { loadedCustomContentVersion } from "@/features/feedback/loadedCustomContentVersion";
import { autoTitleFromCode } from "@/model/sync/autoTitle";
import { dismissSaveFailureNotice, showLoadFailedNotice, showSaveFailureNotice } from "@/utils/saveFailureNotice";
import { showSyncFailedLine } from "@/utils/syncFailedLine";
import { toast } from "@/utils/toast";
import { GENERIC_SAVE_FAILED_MESSAGE } from "@/model/saveFailureDiagnosis";
import { DiagramType } from "@/model/Diagram/Diagram";
import { getEditorDiagramOptions, getCodeFromDiagram, getStoreUpdateAction } from "@/model/Diagram/DiagramTypeConfig";
import EventBus from "@/EventBus";
import { trackEvent } from "@/utils/window";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import { getView, openUrl } from "@/model/globals/forgeGlobal";
import { reloadViewer } from "@/utils/loadFailedRetry";
import LightBulbIcon from '@heroicons/vue/24/outline/LightBulbIcon';
import QuestionMarkCircleIcon from '@heroicons/vue/24/outline/QuestionMarkCircleIcon';
import SparklesIcon from '@heroicons/vue/24/outline/SparklesIcon';
import { canRestoreSpec, restoreSpec } from '@/components/OpenApi/document';
import OpenApiTitle from '@/components/OpenApi/OpenApiTitle.vue';
import DiagramTitleInput from "@/components/Header/DiagramTitleInput.vue";
import DocumentChanges from "@/features/diffViewer/DocumentChanges.vue";
import { snapshot } from "@/features/diffViewer/document";
import { setPublishReview } from "@/utils/analytics/editorMutationTelemetry";
import TemplateGallery from "@/components/TemplateGallery/TemplateGallery.vue";
import { PUBLISH_BLOCK_MESSAGES } from "@/model/editDupGate";
import { getTemplatesForType } from "@/model/Diagram/EditorTemplates";
import { hasAutoOpenedStarterGallery, isStarterMarkedOnlyForSequence, markStarterGalleryAutoOpened } from "@/utils/starterGallery/autoOpenMarker";
import Example from "@/utils/sequence/Example";
import { isAiChatEnabled, isLocalFirstSyncEnabled } from '@/apis/aiTitleFeatureFlag';

// forgeIndex.ts never mounts a genuinely new Sequence/Mermaid/PlantUml macro
// with an empty code string — it always seeds Example.Sequence / .Mermaid /
// .PlantUml as placeholder content (see forgeIndex.ts's `doc = { code:
// Example.Sequence, ... isNew: true }` fallback). A plain `!currentCode`
// check is therefore never true for the normal "insert a brand-new macro"
// flow, so the auto-open feature below silently never fired until this was
// caught by a real Confluence spot check (2026-08-18 — the actual editor
// showed the seeded "Order Service" sample instead of auto-opening the
// gallery). Treat the untouched seed as equivalent to empty.
const SEED_CODE_BY_TYPE = {
  [DiagramType.Sequence]: Example.Sequence,
  [DiagramType.Mermaid]: Example.Mermaid,
  [DiagramType.PlantUml]: Example.PlantUml,
};
function isBlankOrUntouchedSeed(diagramType, code, isNewDiagram) {
  if (!code) return true;
  return !!isNewDiagram && SEED_CODE_BY_TYPE[diagramType] === code;
}

export default {
  name: "Header",
  props: {
    openApi: Object,
    savedDiagram: Object,
    pendingSync: Boolean,
    aiChatOpen: {
      type: Boolean,
      default: false,
    },
  },
  emits: ["toggle-ai-chat", "template-gallery-visibility", "saving-change", "ready-for-code"],
  components: {
    OpenApiTitle,
    DocumentChanges,
    PublishButton,
    TabSwitcher,
    DiagramTitleInput,
    TemplateGallery,
    LightBulbIcon: { render: LightBulbIcon },
    QuestionMarkCircleIcon: { render: QuestionMarkCircleIcon },
    SparklesIcon: { render: SparklesIcon },
  },
  data() {
    const diagram = this.$store.state.diagram;
    const opened = this.openApi
      ? { ...diagram, ...this.openApi.initial }
      : (this.savedDiagram === undefined ? diagram : this.savedDiagram);
    const reviewNew = this.openApi ? this.openApi.isNew && !diagram.loadError : !!diagram.isNew;
    return {
      reviewNew,
      reviewBaseline: !reviewNew && opened && !opened.loadError && !opened.legacyLoadBlocked && !opened.snapshotFallback
        ? snapshot(opened) : null,
      markdownSeed: undefined,
      draftReady: false,
      // ADR-0013 release 3 (local-first-sync-enabled). Unknown = OFF = release 2.
      localFirstOn: false,
      helpUrl: "https://zenuml.com/docs?utm_source=confluence-plugin&utm_medium=help-button&utm_campaign=confluence-plugin",
      diagramOptions: this.openApi ? [] : getEditorDiagramOptions(),
      // Drives the Publish button's spinner + disabled state while the async
      // save/publish chain (saveToPlatform → attachment upload → view.submit)
      // is in flight. Without this the button sits inert for 2–8s with no
      // feedback and stays clickable, so an impatient user can double-fire.
      isSaving: false,
      // Starter-template gallery (#334). Replaces the old external "Examples"
      // link (which sent the user to zenuml.com/mermaid.js.org/plantuml.com
      // docs) with an in-product panel of curated, one-click templates.
      isTemplateGalleryOpen: false,
      aiChatEnabled: false,
    };
  },
  computed: {
    DiagramType() {
      return DiagramType;
    },
    macroType() {
      return this.openApi ? 'openapi' : this.diagramType;
    },
    loadFailed() {
      return !!this.$store.state.diagram.loadError;
    },
    reviewDiagram() {
      const diagram = this.$store.state.diagram;
      // Opening Markdown can populate its buffer without an edit. Ignore the
      // untouched seed in review only, keeping the real buffer for publishing.
      if (this.markdownSeed !== undefined && this.reviewBaseline?.markdownCode === undefined
          && diagram.markdownCode === this.markdownSeed) {
        return { ...snapshot(diagram), markdownCode: undefined };
      }
      return diagram;
    },
    diagramType: {
      get() {
        return this.$store.state.diagram.diagramType;
      },
      set(value) {
        const fromMacroType = this.diagramType;
        if (value !== fromMacroType) {
          const isNewMacro = !this.$store.state.diagram.id;
          trackAnalyticsEvent('macro_type_changed', {
            feature_area: 'macro',
            surface: 'editor',
            macro_type: value,
            from_macro_type: fromMacroType,
            to_macro_type: value,
            operation_mode: isNewMacro ? 'create' : 'edit',
            type_requested: !!this.$store.state.diagram.typeRequested,
            is_new_macro: isNewMacro,
          });
        }
        const firstMarkdown = value === DiagramType.Markdown && this.$store.state.diagram.markdownCode === undefined;
        this.updateDiagramType(value);
        if (firstMarkdown) this.markdownSeed = this.$store.state.diagram.markdownCode;
        if (firstMarkdown && fromMacroType === DiagramType.Mermaid && this.markdownSeed) trackAnalyticsEvent('markdown_seeded_from_mermaid', {
          feature_area: 'content', surface: 'editor', macro_type: 'markdown',
        });
        // Save user's tab preference to localStorage
        try {
          localStorage.setItem('zenuml-preferred-diagram-type', value);
        } catch (e) {
          console.debug('[Header] could not save preferred diagram type', e);
        }
      }
    },
    currentCode() {
      return getCodeFromDiagram(this.$store.state.diagram, this.diagramType);
    },
    saveAndExit: function () {
      return () => {
        if (this.loadFailed) return;
        // Flag OFF = release 2: Publish needs a title.
        if (!this.localFirstOn && !this.$store.state.diagram.title) {
          EventBus.$emit("flash-title-error");
          return;
        }
        if (this.isSaving) return; // guard against double-fire
        // ADR-0013 batch 1 (G3), flag ON: never refuse Publish for a missing
        // title; name the diagram from its content, as the Graph editor does.
        if (!this.$store.state.diagram.title) {
          this.$store.dispatch("updateTitle", autoTitleFromCode(this.currentCode));
        }
        this._publishing = snapshot(this.$store.state.diagram);
        const review = this.$refs.changes?.publishMetrics?.();
        this.startSaving();
        if (this.openApi) {
          this.openApi.saveAndExit(review);
        } else {
          setPublishReview(review);
          EventBus.$emit("save");
        }
      };
    },
    isPublishDisabled: function () {
      // Figma 01.05: the saved diagram did not load.
      if (this.$store.state.diagram.loadError) return true;
      // Flag OFF = release 2: no title, no Publish.
      if (!this.localFirstOn && !this.$store.state.diagram.title) return true;
      return !!this.$store.state.publishBlock;
    },
    publishBlockNote: function () {
      const block = this.$store.state.publishBlock;
      if (!block) return '';
      return PUBLISH_BLOCK_MESSAGES[block] || 'Publishing is unavailable for this diagram here.';
    },
    publishDisabledHint: function () {
      // publishBlock (model/editDupGate.ts): this editor surface cannot link
      // a forked CC back into the macro — publishing here would silently
      // strand the edit. Wins over the title hint.
      const block = this.$store.state.publishBlock;
      if (block) return PUBLISH_BLOCK_MESSAGES[block] || 'Publishing is unavailable for this diagram here.';
      if (this.openApi) return 'Add an API title to publish';
      return this.localFirstOn ? '' : 'Add a diagram title to publish';
    },
    // Hidden while AI chat is open: that panel carries its own Hide/Show code
    // button for the same pane, and two controls for one pane in view at once
    // reads as two different things.
    aiChatAvailable: function () {
      return this.aiChatEnabled && this.diagramType !== DiagramType.Graph && this.diagramType !== DiagramType.Markdown;
    },
  },
  methods: {
    warnLoadFailed() {
      showLoadFailedNotice({
        closeEditor: async () => (await getView()).close(),
        retry: reloadViewer,
      });
    },
    // API drafts have a single source and an exact title, including when
    // invalid YAML prevents an independent title edit reaching info.title.
    draftSignature(draft) {
      return this.openApi ? JSON.stringify([draft.code, draft.title]) : draftContentSignature(draft);
    },
    draftDiffers(draft) {
      if (this.openApi) {
        const { code, title } = this.openApi.initial;
        return draft.code !== code || (draft.title ?? title) !== title;
      }
      // Content only: a title alone (the AI auto-title sets one on open) or a
      // trailing newline the editor adds is not an unsaved change.
      return (draft.keepTitle && draft.title !== (this.$store.state.diagram.title || ''))
        || !sameDraftText(draft.code, this.currentCode)
        || (draft.diagramType && draft.diagramType !== this.diagramType)
        || (typeof draft.buffers?.markdown === 'string' && this.$store.state.diagram.markdownCode === undefined)
        || this.diagramOptions.some(option => typeof draft.buffers?.[option.value] === 'string'
          && !sameDraftText(draft.buffers[option.value], getCodeFromDiagram(this.$store.state.diagram, option.value)));
    },
    // A draft worth keeping: its content differs from what was loaded and
    // from what was just published, and no Publish is mid-commit. Content
    // only — see draftContentSignature.
    isUnsavedDraft(draft) {
      if (this.loadFailed || this._publishCommitting) return false;
      const content = this.draftSignature(draft);
      return draft.keepTitle || (content !== this._originalContent && content !== this._savedContent
        && content !== this._reviewRestoredContent);
    },
    restoreChanges(patch, hasRemaining) {
      if (this.isSaving || this._publishCommitting || !this.reviewBaseline || this.pendingSync || !this.draftReady) return false;
      if (this.loadFailed) return false;
      if (this.openApi && !canRestoreSpec(this.currentCode)) return false;
      const next = { ...this.$store.state.diagram, ...patch };
      const nextDraft = this.currentDraft(next);
      const keepTitle = hasRemaining && (next.title || '') !== (this.reviewBaseline.title || '');
      if (keepTitle && !this.openApi) nextDraft.keepTitle = true;
      if (!this._draftSaver.replaceAfterReview(hasRemaining ? nextDraft : null)) return false;
      if (this.openApi) {
        const previous = this.currentDraft();
        try {
          // Send the unmodified source to Swagger, including comments and JSON.
          restoreSpec(nextDraft.code);
          this.$store.commit('updateTitle', nextDraft.title);
          this.$refs.titleInput?.cancelGeneration?.();
          this._draftSaver.cancel();
          this._hasOpenApiEdits = hasRemaining;
          return true;
        } catch {
          this._draftSaver.save(previous);
          this._draftSaver.flush();
          return false;
        }
      }
      this._keepTitle = keepTitle;
      // A clean review can keep a different active type or a display-only
      // Markdown seed. Do not recreate the draft from those differences.
      this._reviewRestoredContent = hasRemaining ? null : draftContentSignature(nextDraft);
      if ('title' in patch) this.$refs.titleInput?.cancelGeneration?.();
      this.$store.commit('restoreReviewedChanges', patch);
      dismissSaveFailureNotice();
      return true;
    },
    currentDraft(diagram = this.$store.state.diagram) {
      if (this.openApi) return { code: diagram.code ?? '', title: diagram.title ?? '' };
      const buffers = {};
      for (const option of this.diagramOptions) {
        // Preserve an untouched Markdown tab as undefined so first-use seeding still works.
        if (option.value === DiagramType.Markdown && diagram.markdownCode === undefined) continue;
        buffers[option.value] = getCodeFromDiagram(diagram, option.value);
      }
      const title = diagram.title || '';
      return { code: getCodeFromDiagram(diagram, diagram.diagramType), title, diagramType: diagram.diagramType, buffers,
        ...(this._keepTitle && title !== (this.reviewBaseline?.title || '') && { keepTitle: true }) };
    },
    ...mapMutations(["updateDiagramType"]),
    startSaving() {
      this.isSaving = true;
      dismissSaveFailureNotice();
      // Safety net: if neither `saved` nor `save-error` comes back (e.g. an
      // unexpected hang), release the button so the user isn't stranded on a
      // spinner. Set comfortably above the worst-case happy path: saveToPlatform
      // network time + the 8s save-time attachment cap + the 500ms writeback
      // delay in forgeIndex.ts.
      clearTimeout(this._savingTimeout);
      this._savingTimeout = setTimeout(() => { this.isSaving = false; }, 20000);
    },
    stopSaving() {
      this.isSaving = false;
      clearTimeout(this._savingTimeout);
    },
    // The automatic retries gave up on the transient-access shape
    // (forgeIndex.ts). The editor stays open. Write the draft synchronously
    // first; the neutral line claims the changes are kept only when that
    // write is proven. Release 2 (owner 2026-12-05).
    onSaveFailedTransient() {
      this.stopSaving();
      if (flushDraftForSaveFailure(this._draftScope, this.currentDraft())) {
        showSyncFailedLine();
      } else {
        toast({ message: GENERIC_SAVE_FAILED_MESSAGE, duration: 5000 });
      }
    },
    // ADR-0013 release 3, Figma 03.09 (owner 2026-12-06). Refused at
    // Publish (R1): the notice claims the changes are kept only when the draft
    // write is proven; otherwise nothing is kept anywhere (P3a).
    onSaveRefused() {
      this.stopSaving();
      const kept = flushDraftForSaveFailure(this._draftScope, this.currentDraft());
      this.showFailureNotice(kept ? 'refused' : 'local-copy-failed');
    },
    showFailureNotice(kind) {
      showSaveFailureNotice(kind, {
        publish: () => this.saveAndExit(),
        copyCode: () => this.currentCode || '',
      });
    },
    // An automatic retry is scheduled: keep the button busy through the pause
    // plus the usual 20 s budget for the attempt itself, so the safety net
    // cannot release it mid-retry and allow a parallel save.
    // The button keeps its normal "Publishing…" state; no retry count is
    // shown (owner 2026-12-05).
    onSaveRetrying({ delayMs } = {}) {
      this.isSaving = true;
      clearTimeout(this._savingTimeout);
      this._savingTimeout = setTimeout(() => this.stopSaving(), (Number(delayMs) || 0) + 20000);
    },
    // #334: opens the starter-template gallery panel. Keeps the pre-existing
    // "template click" legacy signal (unknown downstream consumers) and adds
    // the new editor_template_gallery_opened event alongside it, rather than
    // replacing one tracker with the other. `trigger` defaults to 'manual'
    // (the Templates-button click path); the mounted() auto-open path below
    // calls this with 'auto_first_open' explicitly. The button binds
    // `@click="openTemplateGallery()"` (with parens) rather than a bare
    // method reference, so Vue does NOT pass the native MouseEvent as the
    // `trigger` argument.
    //
    // Onboarding funnel: this is the producer of editor_starter_shown for
    // BOTH triggers. `entry_point` reuses the existing EntryPoint values
    // rather than adding a new one: 'macro_toolbar' for the manual click
    // (unchanged), 'page_editor' for auto-open — the same value forgeIndex.ts
    // already uses for macro_create_started, since auto-open fires at the
    // same "the page editor just opened a brand-new macro" moment. Fired
    // only when the macro is genuinely new and still empty, which is the
    // "starter surface on an empty new macro" condition the event documents.
    // An editing session or a new macro that already has code (e.g. a
    // restored draft) does not fire it, since the starter surface isn't
    // replacing a blank slate there. The legacy "template click" signal only
    // fires for a real click — auto-open didn't originate from one.
    openTemplateGallery(trigger = "manual") {
      if (trigger === "manual") {
        trackEvent("template", "click", this.diagramType);
      }
      const isNewMacro = !this.$store.state.diagram.id;
      trackAnalyticsEvent("editor_template_gallery_opened", {
        feature_area: "macro",
        surface: "editor",
        macro_type: this.diagramType,
        is_new_macro: isNewMacro,
        template_gallery_trigger: trigger,
      });
      if (!this.openApi && isNewMacro && isBlankOrUntouchedSeed(this.diagramType, this.currentCode, this.$store.state.diagram.isNew)) {
        trackAnalyticsEvent("editor_starter_shown", {
          feature_area: "macro",
          surface: "editor",
          macro_type: this.diagramType,
          entry_point: trigger === "auto_first_open" ? "page_editor" : "macro_toolbar",
          trigger,
        });
      }
      this.isTemplateGalleryOpen = true;
    },
    closeTemplateGallery() {
      this.isTemplateGalleryOpen = false;
    },
    // Applies the chosen template's DSL into the current diagram-type's code
    // field via the same store action the CodeMirror editor dispatches on
    // every keystroke (getStoreUpdateAction) — Editor.vue's `watch(code)`
    // then pushes the new doc into the editor. A plain buffer replace: the
    // user can Ctrl/Cmd+Z it in CodeMirror, and nothing reaches Confluence
    // until Publish, so no destructive-overwrite guard is needed here.
    applyTemplate(template) {
      const action = getStoreUpdateAction(this.diagramType);
      if (action) this.$store.dispatch(action, template.dsl);
      trackAnalyticsEvent("editor_template_applied", {
        feature_area: "macro",
        surface: "editor",
        template_id: template.id,
        macro_type: this.diagramType,
        is_new_macro: !this.$store.state.diagram.id,
      });
      this.isTemplateGalleryOpen = false;
    },
    async helpClick() {
      trackEvent("help", "click", this.openApi ? "open-api" : this.diagramType);
      await openUrl(this.helpUrl);
    },
  },
  watch: {
    isSaving(saving) {
      this.$emit('saving-change', saving);
    },
    // Lets Workspace keep other overlays (the MCP new-diagram promo) out of
    // the way while the starter gallery is open.
    isTemplateGalleryOpen(open) {
      this.$emit("template-gallery-visibility", open);
      // After the gallery has left the DOM, so focus is no longer inside it.
      if (!open) this.$nextTick(() => this.$emit("ready-for-code"));
    },
    aiChatAvailable: {
      immediate: true,
      handler(visible, wasVisible) {
        if (visible && !wasVisible) {
          trackAnalyticsEvent('ai_chat_button_shown', {
            feature_area: 'ai',
            surface: 'editor',
            macro_type: this.macroType,
          });
        }
      },
    },
    loadFailed(failed) {
      if (!failed) return;
      this._draftSaver?.cancel();
      this.warnLoadFailed();
    },
    // The gallery overlay covers the TabSwitcher while open, so a mouse
    // click can't reach it — but there's no focus trap, so keyboard/AT
    // navigation could still tab to a hidden tab button and switch
    // diagramType. Closing on change avoids a template list that reacts
    // out from under the user mid-interaction, and keeps `applyTemplate`
    // (which re-reads getStoreUpdateAction(this.diagramType) at click time)
    // acting on the type the user actually opened the panel for.
    diagramType() {
      this.isTemplateGalleryOpen = false;
    },
  },
  async mounted() {
    // Not awaited: the flag is a network round trip, and nothing below reads
    // it. Awaiting it here pushed the preferred-type switch past that trip, so
    // a new diagram rendered the Sequence placeholder first and forgeIndex
    // labelled its macro_create_started / macro_viewed as `sequence`.
    // isAiChatEnabled never rejects (a failed lookup resolves false).
    isAiChatEnabled().then((enabled) => { this.aiChatEnabled = enabled; });

    // Figma 01.05: an existing macro whose saved diagram could not be loaded.
    // Show the warning and stop: no type switch, starter gallery, drafts or
    // close guard — there is nothing of the user's to keep in this editor.
    if (this.$store.state.diagram.loadError) {
      this.warnLoadFailed();
      return;
    }

    // Load user's preferred diagram type from localStorage for new diagrams.
    //
    // Skipped when the type was explicitly ASKED for — the byline's type picker
    // and a pasted /new/<type> link both seed the doc and set `typeRequested`
    // (see applyRequestedDiagramType). A remembered preference is a default, and
    // a default must not overrule a choice the user just made: picking Flowchart
    // in the byline opened a Sequence editor for anyone whose last diagram was a
    // sequence, which is most people.
    // isNew alone is not enough: the byline activation and the title draft store
    // it in the saved body, and a saved diagram keeps its own type.
    const isNewDiagram = this.$store.state.diagram.isNew && !this.$store.state.diagram.id;
    const typeWasRequested = !!this.$store.state.diagram.typeRequested;
    if (!this.openApi && isNewDiagram && !typeWasRequested) {
      // Mermaid unless the user has a remembered type. This is the only place
      // that decides it: the Sequence type forgeIndex seeds is a placeholder.
      let type = DiagramType.Mermaid;
      // Storage can throw (blocked site data); an uncaught throw here would
      // reject mounted() before the draft saver and close guard are installed.
      try {
        const saved = localStorage.getItem('zenuml-preferred-diagram-type');
        if (this.diagramOptions.some(option => option.value === saved)) type = saved;
        // Used the old Sequence default without ever switching tabs.
        else if (saved === null && isStarterMarkedOnlyForSequence()) type = DiagramType.Sequence;
      } catch (e) {
        console.debug('[Header] could not read preferred diagram type', e);
      }
      this.updateDiagramType(type);
    }

    this._originalDraft = JSON.stringify(this.currentDraft());
    this._originalContent = this.draftSignature(this.currentDraft());
    if (this.reviewBaseline) this._originalContent = this.draftSignature(this.currentDraft(this.reviewBaseline));

    // Pre-resolve cloudId so the synchronous onClose path has it.
    await primeCloudId();
    if (this.$.isUnmounted || this.loadFailed) return;

    // Onboarding funnel: auto-open the starter-template gallery on first
    // entry to an empty NEW macro, instead of a blank canvas. Mixpanel
    // (macro_create_succeeded, 2026-05-18..08-17): 33.6% of tenants that
    // created a first diagram never created a second one.
    //
    // Guarded by all three: create mode (isNewMacro), source empty
    // (this.currentCode, captured above before any draft restore is
    // applied), and the macro type actually has templates (Graph/OpenApi/
    // Embed don't — getTemplatesForType returns [] for those, see
    // EditorTemplates.ts). Once per cloudId+macro-type per browser — see
    // utils/starterGallery/autoOpenMarker.ts for why that's the scope
    // ("per user" proxy) instead of accountId. The marker is written BEFORE
    // opening, so it also covers "dismissing must never re-open in this or
    // a later session": the decision to auto-open is made at most once,
    // regardless of what the user does with the gallery afterward.
    const isNewMacro = !this.$store.state.diagram.id;
    if (!this.openApi && isNewMacro && isBlankOrUntouchedSeed(this.diagramType, this.currentCode, this.$store.state.diagram.isNew) && getTemplatesForType(this.diagramType).length > 0) {
      const cloudId = getCachedCloudId() || 'unknown-cloud';
      if (!hasAutoOpenedStarterGallery(cloudId, this.diagramType)) {
        markStarterGalleryAutoOpened(cloudId, this.diagramType);
        this.openTemplateGallery("auto_first_open");
      }
    }
    if (!this.isTemplateGalleryOpen) this.$emit("ready-for-code");

    // New diagrams share one scope per page (not per type) so changing the
    // preferred tab cannot hide an unsaved document; existing content remains
    // scoped by its id.
    this._draftScope = this.$store.state.diagram.id
      ? `edit:${this.$store.state.diagram.id}`
      : newDraftScope(this.openApi ? 'openapi' : 'diagram');
    this._draftSaver = makeDebouncedDraftSaver(this._draftScope, 500);
    // ADR-0013 release 3 is behind local-first-sync-enabled (division
    // decision 2026-12-05): flag OFF = release 2 draft rules, no P3 notice.
    // The API publisher has its own writeback contract and still requires a title.
    this.localFirstOn = !this.openApi && await isLocalFirstSyncEnabled();
    // Unmounted while the flag was read (editor closed): register nothing.
    if (this.$.isUnmounted) return;
    setLocalFirstDraftRules(this.localFirstOn);
    if (this.localFirstOn) {
      // ADR-0013 G1 (P3): a draft that cannot be written is the one case that
      // may interrupt; said once per editor session.
      onDraftWriteFailed(() => this.showFailureNotice('draft-write-failed'));
    } else {
      // Release 2: no notice for a failed draft write.
      resetDraftWriteFailureNotice();
    }

    // Restore if a newer draft exists than the loaded diagram.
    // Site-wide new-macro keys (`new:diagram`, older `new:<type>`) are not
    // read: they cannot tell which page wrote them. (Age no longer deletes
    // drafts, ADR-0013 P5; these keys are simply never read.)
    const draft = await loadDraft(this._draftScope);
    if (this.$.isUnmounted || this.loadFailed) return;
    // ADR-0013 batch 1 (G2): age never deletes a draft. It is offered unless
    // it is identical to what loaded; a draft based on an older version than
    // the loaded one is a conflict, kept and offered, never applied.
    const loadedVersion = loadedCustomContentVersion(this.$store.state.diagram.id ? String(this.$store.state.diagram.id) : undefined);
    setDraftBaseVersion(loadedVersion);
    if (draft && !this.localFirstOn) {
      // A late edit may have been flushed just before the publish timestamp
      // was assigned. It is still newer than the submitted text.
      const savedVersionUpdatedAt = getCachedSavedVersionUpdatedAt() ?? this.$store.state.diagram.updatedAt;
      if ((draft.editedDuringPublish || isDraftNewerThanSaved(draft, savedVersionUpdatedAt)) && this.draftDiffers(draft)) {
        EventBus.$emit("draft-available", {
          scope: this._draftScope,
          draft,
        });
      } else {
        // Draft is older than the saved diagram — discard it.
        await clearDraft(this._draftScope);
      }
    } else if (draft) {
      const decision = decideDraftOnOpen(draft, {
        differs: this.draftDiffers(draft),
        currentVersion: loadedVersion,
        savedUpdatedAt: getCachedSavedVersionUpdatedAt() ?? this.$store.state.diagram.updatedAt,
      });
      if (decision.action === 'offer') {
        EventBus.$emit("draft-available", {
          scope: this._draftScope,
          draft,
          conflict: decision.conflict,
        });
      } else {
        // Identical to the loaded diagram: nothing to keep.
        await clearDraft(this._draftScope);
      }
    }

    // Unmounted during the awaits above (editor closed): register nothing.
    if (this.$.isUnmounted) return;
    // Persist on every change (debounced).
    this.draftReady = true;
    this._unwatchDraft = this.$watch(
      () => this.currentDraft(),
      (val) => {
        if (this.isUnsavedDraft(val)) {
          if (this.openApi) this._hasOpenApiEdits = true;
          this._draftSaver?.save(val);
        } else {
          this._draftSaver?.cancel();
          // Typing back to the original removes only this session's API draft.
          if (this._hasOpenApiEdits && !this._publishCommitting && !this.loadFailed) {
            this._draftSaver.replaceAfterReview(null);
            this._hasOpenApiEdits = false;
          }
        }
      },
    );

    // Close-without-save outcome (macro_create_cancelled / macro_edit_cancelled).
    // The modal X is the only close control, so this listener is the only
    // place the abandonment can be observed. Mode is fixed at mount; the type
    // is read at close because the type tabs can change it.
    this._closeOutcomeOff = registerEditorCloseTracking({
      getMacroType: () => this.macroType,
      operationMode: (this.openApi ? !this.openApi.isNew : this.$store.state.diagram.id) ? 'edit' : 'create',
      hadChanges: () => JSON.stringify(this.currentDraft()) !== this._originalDraft,
    });
    // Registered BEFORE the draft guard: the close-flow integration spec
    // invokes the last view.onClose handler and expects the draft saver.

    // Wire the platform close hook. ashraf.teleb85 reported the iframe is
    // sometimes destroyed before view.onClose finishes, so we keep the body
    // synchronous: flush the pending debounced write directly to localStorage.
    this._closeGuardOff = setupCloseGuard(() => {
      if (!this.isUnsavedDraft(this.currentDraft())) return;
      const cloudId = getCachedCloudId();
      if (cloudId) {
        saveDraftSync(this._draftScope, cloudId, this.currentDraft());
      }
    });

    // Clear draft + release the Publish button on successful publish. (On the
    // common path view.submit tears the iframe down first, but the viewer-
    // launched modal can stay open, so resetting here matters.)
    this._onPublished = () => {
      this._hasOpenApiEdits = false;
      this._keepTitle = false;
      this._reviewRestoredContent = null;
      this.reviewBaseline = this._publishing || snapshot(this.$store.state.diagram);
      this.reviewNew = false;
      this._originalContent = this.draftSignature(this.currentDraft(this.reviewBaseline));
      this._originalDraft = JSON.stringify(this.currentDraft(this.reviewBaseline));
      this._publishing = null;
      this.stopSaving();
      this._draftSaver?.cancel();
      this._savedContent = this._originalContent;
      this._publishCommitting = false;
      if (this.isUnsavedDraft(this.currentDraft())) this._draftSaver?.save(this.currentDraft());
      else clearDraft(this._draftScope);
    };
    EventBus.$on('saved', this._onPublished);

    // Publish has saved the content and is about to call view.submit /
    // view.close, which can destroy this iframe before 'saved' is emitted.
    // Clear the draft synchronously and stop every writer (debounced saver,
    // watcher, close guard) from re-creating it during teardown — including
    // a late auto-title change.
    this._onPublishCommitting = (id) => {
      this._publishCommitting = true;
      const current = this.currentDraft();
      const submitted = this._publishing ? this.currentDraft(this._publishing) : current;
      this._savedContent = this.draftSignature(submitted);
      this._draftSaver?.cancel();
      // A delayed update or a save that outlived the busy timeout can leave
      // newer text in the editor. The iframe may disappear before 'saved'.
      if (this.draftSignature(current) !== this._savedContent) {
        const scope = id ? `edit:${id}` : this._draftScope;
        // The macro's updatedAt can be stamped *after* this synchronous write.
        // Offer a differing copy for recovery even in that order.
        const kept = flushDraftForSaveFailure(scope, { ...current, editedDuringPublish: true });
        if (!kept || scope === this._draftScope) return;
      }
      clearDraftSync(this._draftScope);
    };
    EventBus.$on('publish-committing', this._onPublishCommitting);

    // view.submit / view.close threw after commit: the macro still points at
    // the old content, so write the draft back as the retry anchor.
    this._onPublishCommitFailed = () => {
      if (!this._publishCommitting) return;
      this._publishCommitting = false;
      this._savedContent = null;
      const draft = this.currentDraft();
      const cloudId = getCachedCloudId();
      if (cloudId && !this.loadFailed && this.draftSignature(draft) !== this._originalContent) {
        saveDraftSync(this._draftScope, cloudId, draft);
      }
    };
    EventBus.$on('publish-commit-failed', this._onPublishCommitFailed);

    // Release the Publish button when a save fails — forgeIndex.ts keeps the
    // dialog open for retry, so without this the spinner would never clear.
    this._onSaveError = () => { this._publishing = null; this.stopSaving(); };
    EventBus.$on('save-error', this._onSaveError);
    this._onSaveRetrying = (notice) => this.onSaveRetrying(notice);
    EventBus.$on('save-retrying', this._onSaveRetrying);
    this._onSaveFailedTransient = () => this.onSaveFailedTransient();
    EventBus.$on('save-failed-transient', this._onSaveFailedTransient);
    // Release 3 only: forgeIndex.ts emits these with local-first-sync-enabled ON.
    this._onSaveRefused = () => this.onSaveRefused();
    EventBus.$on('save-refused', this._onSaveRefused);
    this._onLocalCopyFailed = () => {
      this.stopSaving();
      this.showFailureNotice('local-copy-failed');
    };
    EventBus.$on('local-copy-failed', this._onLocalCopyFailed);

    // Restore handler: load the draft into the store + clear it. Uses the
    // diagram-type-specific update action (sequence → updateCode2,
    // mermaid → updateMermaidCode, etc.) so the right code field is set.
    this._onRestore = (payload) => {
      if (payload?.scope !== this._draftScope || !payload?.draft) return;
      if (this.loadFailed || this.isSaving || this._publishCommitting) return;
      const draft = payload.draft;
      if (this.openApi) {
        // Keep the recovered copy available until Publish or explicit discard.
        try {
          restoreSpec(draft.code);
          if (draft.title != null) this.$store.commit('updateTitle', draft.title);
          this.$refs.titleInput?.cancelGeneration?.();
          this._draftSaver.save(this.currentDraft());
          this._draftSaver.flush();
        } catch {
          console.error('[draft-restore] OpenAPI restore failed');
        }
        return;
      }
      for (const option of this.diagramOptions) {
        const buffer = draft.buffers?.[option.value];
        if (typeof buffer === 'string') this.$store.dispatch(getStoreUpdateAction(option.value), buffer);
      }
      if (draft.diagramType && this.diagramOptions.some(option => option.value === draft.diagramType)) {
        this.updateDiagramType(draft.diagramType);
      }
      const action = getStoreUpdateAction(this.diagramType);
      if (action) this.$store.dispatch(action, draft.code);
      this._keepTitle = !!draft.keepTitle;
      if (draft.title || draft.keepTitle) this.$store.dispatch("updateTitle", draft.title);
      clearDraft(this._draftScope);
    };
    EventBus.$on('draft-restore', this._onRestore);
  },
  beforeUnmount() {
    this._closeGuardOff?.();
    this._closeOutcomeOff?.();
    this._draftSaver?.flush();
    this._unwatchDraft?.();
    clearTimeout(this._savingTimeout);
    if (this._onPublished) EventBus.$off('saved', this._onPublished);
    if (this._onPublishCommitting) EventBus.$off('publish-committing', this._onPublishCommitting);
    if (this._onPublishCommitFailed) EventBus.$off('publish-commit-failed', this._onPublishCommitFailed);
    if (this._onSaveError) EventBus.$off('save-error', this._onSaveError);
    if (this._onSaveRetrying) EventBus.$off('save-retrying', this._onSaveRetrying);
    if (this._onSaveFailedTransient) EventBus.$off('save-failed-transient', this._onSaveFailedTransient);
    if (this._onSaveRefused) EventBus.$off('save-refused', this._onSaveRefused);
    if (this._onLocalCopyFailed) EventBus.$off('local-copy-failed', this._onLocalCopyFailed);
    dismissSaveFailureNotice();
    if (this._onRestore) EventBus.$off('draft-restore', this._onRestore);
  },
};
</script>

<style scoped>
/* Quiet status line under the toolbar (F04): neutral text, no alert colour. */
.publish-block-note {
  padding: 6px 24px;
  font-size: 12px;
  line-height: 1.4;
  color: #44546F;
  background: #F7F8F9;
  border-bottom: 1px solid #DCDFE4;
}
/* Diagram-type tabs raised into a notch straddling the header's top edge,
   concave shoulders cut into the divider — see Claude Design
   preview/toolbar-header-notch.html. */
.toolbar {
  /* Equal side tracks keep the tabs centered as titles and actions change. */
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
}
.document-info .document-title { height: 24px; max-width: 100%; margin-left: -9px; }

.notch {
  position: relative;
  flex-shrink: 0;
  /* Hangs DOWN from the top of the header, 32px tall inside a 48px band so
     its bottom edge never reaches the work area below. border-top:0 keeps the
     top edge open; drawing one there leaves two floating stubs, because the
     side borders are still painted full height. */
  top: 0;
  height: 32px;
  display: flex;
  align-items: center;
  background: #fff;
  border: 1px solid #E5E7EB;
  border-top: 0;
  border-radius: 0 0 12px 12px;
  padding: 0 6px;
  box-sizing: border-box;
}

@media (max-width: 1280px) {
  .toolbar {
    padding-left: 12px;
    padding-right: 12px;
  }

  .editor-header-actions {
    gap: 6px;
  }

  .toolbar:not(.openapi-toolbar) .editor-action-label {
    display: none;
  }
}

@media (max-width: 1000px) {
  .notch :deep([role="tab"]) {
    padding-left: 8px;
    padding-right: 8px;
  }

  .editor-header-actions > button {
    padding-left: 6px;
    padding-right: 6px;
  }
}
</style>
