<template>
  <div id="forge-graph-editor">
    <!-- noExitBtn=1 suppresses DrawIO's standalone "Exit" button. The Atlassian
         header X is the canonical close affordance and onClose autosaves drafts.
         saveAndExit=1 keeps the explicit-publish button; publishClose=1
         relabels it from "Save & Exit" to "Publish" via mxResources. -->
    <iframe
      ref="drawioFrame"
      :src="iframeSrc"
      class="drawio-frame"
      @load="onFrameLoad"
    ></iframe>
    <!-- Title input overlays the iframe at the top-right, positioned to share
         DrawIO's toolbar row visually (matching the official drawio Confluence
         plugin's filename placement). The right offset clears DrawIO's
         Save & Exit button. currentXml feeds the AI auto-title watcher with the
         live diagram content (initial body, then each DrawIO autosave). -->
    <DrawIoExtension :doc="doc" :current-xml="currentXml" :editor-mode="editorMode" />
    <!-- MCP promo (useEditorMcpPromo). Fed only from autosaves DrawIO marks
         modified: its load-time autosave is not an edit by the author, and
         treating it as one would hide the new-diagram card at once. It sits
         in the canvas's bottom-right corner: clear of the shape library on the
         left, the Format panel (240px) on the right and the page tabs below. -->
    <EditorMcpPromo
      v-if="!loadFailed"
      diagram-type="graph"
      :code="mcpPromoXml"
      :diagram-id="customContentId || ''"
      :diagram-title="doc?.title || ''"
      corner="bottom-right"
      :inset-side="264"
      :inset-bottom="48"
      :lift-feedback="false"
    />
    <!-- Publishing overlay. The graph macro's Publish button lives INSIDE the
         DrawIO iframe (Save & Exit, relabeled), so unlike the other editors it
         can't show the PublishButton "Publishing…" spinner. Without this,
         clicking Publish gives no feedback while saveGraphAndExit uploads to
         Confluence and redirects (~½s+). This overlay fills that gap and blocks
         further interaction until the modal closes. -->
    <div
      v-if="publishing"
      class="publishing-overlay"
      role="status"
      aria-live="polite"
    >
      <svg class="publishing-spinner" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
      <span class="publishing-label">Publishing…</span>
    </div>
  </div>
</template>

<script>
import DrawIoExtension from "@/components/DrawIoExtension/DrawIoExtension.vue";
import EditorMcpPromo from "@/components/AgentLink/EditorMcpPromo.vue";
import "@/components/DrawIoExtension/graphEditor.css";
import { getView, getContext as initForgeContext, isInserting } from '@/model/globals/forgeGlobal';
import { setupCloseGuard } from "@/utils/closeGuard";
import { registerEditorCloseTracking } from "@/utils/analytics/editorCloseOutcome";
import { makeDebouncedDraftSaver, loadDraft, clearDraft, primeCloudId, getCachedCloudId, getCachedSavedVersionUpdatedAt, saveDraftSync, decideDraftOnOpen, isDraftNewerThanSaved, setLocalFirstDraftRules, clearDraftSync, newDraftScope, onDraftWriteFailed, resetDraftWriteFailureNotice, flushDraftForSaveFailure } from "@/utils/draftStore";
import { toast } from "@/utils/toast";
import { showSyncFailedLine } from "@/utils/syncFailedLine";
import { GENERIC_SAVE_FAILED_MESSAGE } from "@/model/saveFailureDiagnosis";
import { dismissSaveFailureNotice, showLoadFailedNotice, showSaveFailureNotice } from "@/utils/saveFailureNotice";
import { reloadViewer } from "@/utils/loadFailedRetry";
import { isLocalFirstSyncEnabled } from "@/apis/aiTitleFeatureFlag";
import EventBus from "@/EventBus";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import { clearFeedbackDock, graphFeedbackDock, setFeedbackDock } from "@/features/feedback/feedbackDock";
import { notifyAiTitleSaved } from "@/composables/useAutoTitle";
import { createEditorIconLoader } from "@/utils/graph/editorExternalIcons";
import {
  buildDrawioEditorSrc,
  normalizeGraphEditorMode,
  setGraphEditorMode,
  wasContentPreserved,
} from "@/utils/graph/graphEditorMode";
import {
  findDrawioMenubar,
  hideDrawioFilename,
  injectGraphModeSwitch,
} from "@/components/DrawIoExtension/graphModeSwitch";

const EMPTY_GRAPH = `<mxfile>
  <diagram name="Page-1">
    <mxGraphModel dx="1434" dy="540" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;

export default {
  name: "ForgeGraphEditor",
  components: {
    DrawIoExtension,
    EditorMcpPromo,
  },
  props: {
    graphXml: String,
    boardGraphXml: String,
    saveGraphAndExit: Function,
    doc: Object,
    customContentId: { type: String, default: undefined },
    graphEditorMode: { type: String, default: 'diagram' },
    // Version number of the loaded content (ADR-0013 batch 1: draft base).
    loadedVersion: { type: Number, default: undefined },
  },
  computed: {
    // Live diagram content for the AI auto-title watcher: the latest DrawIO
    // autosave xml for the active mode, otherwise that mode's saved body.
    currentXml() {
      return this.xmlForMode(this.editorMode);
    },
    // Figma 01.05: the saved diagram did not load (forge-graph-editor.ts).
    loadFailed() {
      return !!this.doc?.loadError;
    },
    iframeSrc() {
      return buildDrawioEditorSrc(this.editorMode, !this.loadFailed);
    }
  },
  methods: {
    // Publish what the editor holds (the last 'save' or autosave XML). Called
    // from DrawIO's Publish and from the release-3 notice (Figma 03.09).
    async publishCurrent() {
      dismissSaveFailureNotice();
      window.graphXml = this.diagramXml;
      // ensureTitle may block on user input (title prompt) — only show the
      // "Publishing…" overlay once a title exists and the actual upload starts.
      await window.ensureTitle();
      // Record acceptance if the title still showing is the AI-generated one
      // (no-op when the user typed their own). Mirrors forgeIndex.ts's save
      // handler for the code editors.
      notifyAiTitleSaved({
        title: this.$store?.state?.diagram?.title,
        contentId: this.$store?.state?.diagram?.id,
      });
      this.publishing = true;
      const published = await this.saveGraphAndExit({
        graphXml: this.diagramXml,
        boardGraphXml: this.boardXml,
      });
      // On success the redirect (view.submit/close) tears down this modal, so
      // the overlay stays up until it closes. On failure saveGraphAndExit has
      // already toasted and kept the editor open — clear the overlay to retry.
      if (!published) {
        this.publishing = false;
      }
    },
    showFailureNotice(kind) {
      // No "Copy code": the Graph editor has no code pane (Figma 03.09).
      showSaveFailureNotice(kind, { publish: () => { void this.publishCurrent(); } });
    },
    sendToFrame(data) {
      if (this.$refs.drawioFrame) {
        this.$refs.drawioFrame.contentWindow?.postMessage(JSON.stringify(data), '*');
      }
    },
    /**
     * The one path for every `load` (init, frame reload on mode switch, draft
     * restore). Icons from icons.diagrams.net are fetched through our backend and
     * installed in the frame first, so the cells draw them; the XML sent is the
     * original. Waits only when there is something to fetch, for a bounded time,
     * and loads even when that fails. A newer load supersedes an older pending one.
     */
    loadIntoFrame(xml) {
      const ticket = ++this.loadTicket;
      const send = () => {
        if (ticket !== this.loadTicket || this.isUnmounted) return;
        this.sendToFrame({ action: 'load', xml, autosave: 1 });
      };
      let pending = null;
      try {
        pending = this.iconLoader.prepare(this.$refs.drawioFrame?.contentWindow, xml);
      } catch (e) {
        console.error('ForgeGraphEditor: external icon setup failed:', e);
      }
      if (pending) pending.then(send, send);
      else send();
    },
    xmlForLoad() {
      return this.xmlForMode(this.editorMode) || EMPTY_GRAPH;
    },
    xmlForMode(mode) {
      return mode === 'board' ? this.boardXml : this.diagramXml;
    },
    setXmlForMode(mode, xml) {
      if (typeof xml !== 'string') return;
      if (mode === 'board') this.boardXml = xml;
      else this.diagramXml = xml;
    },
    draftScopeBase() {
      const diagramId = this.$store?.state?.diagram?.id;
      return diagramId ? `edit:${diagramId}` : newDraftScope('graph');
    },
    draftScopeForMode(mode) {
      return `${this.draftScopeBase()}:${normalizeGraphEditorMode(mode)}`;
    },
    /**
     * Pre-Board releases keyed graph drafts without the mode suffix. A draft
     * written by the currently deployed build would otherwise be unreachable
     * after this ships, and never cleared.
     */
    legacyDraftScope() {
      return this.draftScopeBase();
    },
    /**
     * Offer the newest draft for `scope`, or clear it when it is stale.
     * Returns true when a restore prompt was emitted.
     */
    async offerDraftForScope(scope, mode) {
      const draft = await loadDraft(scope);
      if (!draft) return false;
      const baseline = this.xmlForMode(mode) || '';
      if (!this.localFirstOn) {
        // Release 2 (local-first-sync-enabled OFF): offer only a newer draft.
        const savedVersionUpdatedAt = getCachedSavedVersionUpdatedAt() ?? this.$store?.state?.diagram?.updatedAt;
        if (
          (!draft.graphEditorMode || draft.graphEditorMode === mode)
          && isDraftNewerThanSaved(draft, savedVersionUpdatedAt)
          && draft.code !== baseline
        ) {
          EventBus.$emit('draft-available', { scope, draft });
          return true;
        }
        await clearDraft(scope);
        return false;
      }
      // ADR-0013 batch 1 (G2), flag ON: age never deletes a draft; only one identical
      // to the loaded XML is discarded. An older base version is a conflict,
      // kept and offered.
      const decision = decideDraftOnOpen(draft, {
        differs: (!draft.graphEditorMode || draft.graphEditorMode === mode) && draft.code !== baseline,
        currentVersion: this.loadedVersion,
        savedUpdatedAt: getCachedSavedVersionUpdatedAt() ?? this.$store?.state?.diagram?.updatedAt,
      });
      if (decision.action === 'offer') {
        EventBus.$emit('draft-available', { scope, draft, conflict: decision.conflict });
        return true;
      }
      await clearDraft(scope);
      return false;
    },
    onFrameLoad() {
      // Send the XML belonging to the active mode. Diagram and Board are
      // intentionally independent, so a reload never borrows the other
      // surface's document. autosave:1 makes DrawIO emit 'autosave' events on
      // every model change.
      const xml = this.xmlForLoad();
      if (xml) {
        this.loadIntoFrame(xml);
      }
      this.scheduleMountModeSwitch();
    },
    modeSwitchProps(extra) {
      return {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: 'graph',
        ...extra,
      };
    },
    switchGraphEditorMode(toMode) {
      const to = normalizeGraphEditorMode(toMode);
      const from = this.editorMode;
      if (to === from) return;
      const currentXml = this.xmlForMode(from) || '';
      const savedXml = (from === 'board' ? this.boardGraphXml : this.graphXml) || '';
      const hasUnsaved = !!this.drawioModified || currentXml !== savedXml;
      trackAnalyticsEvent('graph_editor_mode_switch_requested', this.modeSwitchProps({
        from_mode: from,
        to_mode: to,
        has_unsaved_changes: hasUnsaved,
      }));
      this.pendingModeSwitch = {
        from,
        to,
        expectedXml: this.xmlForMode(to) || '',
        startedAt: Date.now(),
      };
      this.drawioModified = false;
      this.draftSaver?.flush();
      this.draftScope = this.draftScopeForMode(to);
      if (!this.loadFailed) this.draftSaver = makeDebouncedDraftSaver(this.draftScope, 500);
      setGraphEditorMode(to);
      this.editorMode = to;
      setFeedbackDock(graphFeedbackDock(to));
      // The target mode may hold a draft from an earlier session. Without this
      // it was never offered, and the next publish deleted it.
      void this.offerDraftForScope(this.draftScope, to);
    },
    mountModeSwitch(doc) {
      if (this.isUnmounted) return;
      const frameDoc = doc || this.$refs.drawioFrame?.contentDocument;
      if (!frameDoc) return;
      hideDrawioFilename(frameDoc);
      const menubar = findDrawioMenubar(frameDoc);
      if (!menubar) return;
      const menuItems = [...menubar.querySelectorAll('.geMenubar > a, .geMenubar > .geItem')]
      const help = menuItems.find((el) => (el.textContent || '').trim() === 'Help')
        || menuItems[menuItems.length - 1]
      let reservedLeftPx = 0
      if (help) {
        const menubarRect = menubar.getBoundingClientRect()
        const helpRect = help.getBoundingClientRect()
        reservedLeftPx = Math.max(0, helpRect.right - menubarRect.left + 8)
      }
      injectGraphModeSwitch(menubar, {
        mode: this.editorMode,
        onSelect: (mode) => this.switchGraphEditorMode(mode),
        reservedLeftPx,
        reservedRightPx: 300,
      });
    },
    scheduleMountModeSwitch() {
      this.mountTimers.forEach((id) => clearTimeout(id));
      this.mountTimers = [0, 100, 300, 800].map((ms) =>
        setTimeout(() => this.mountModeSwitch(), ms)
      );
    },
    finishPendingModeSwitch(loadedXml) {
      const pending = this.pendingModeSwitch;
      if (!pending) return;
      const contentPreserved = pending.expectedXml
        ? wasContentPreserved(pending.expectedXml, loadedXml)
        : !!loadedXml;
      trackAnalyticsEvent('graph_editor_mode_switch_succeeded', this.modeSwitchProps({
        from_mode: pending.from,
        to_mode: pending.to,
        reload_duration_ms: Date.now() - pending.startedAt,
        content_preserved: contentPreserved,
      }));
      this.pendingModeSwitch = null;
    },
  },
  data() {
    const editorMode = normalizeGraphEditorMode(this.graphEditorMode);
    setGraphEditorMode(editorMode);
    return {
      // ADR-0013 release 3 (local-first-sync-enabled). Unknown = OFF = release 2.
      localFirstOn: false,
      editorMode,
      pendingModeSwitch: null,
      mountTimers: [],
      isUnmounted: false,
      drawioModified: false,
      // The source the MCP promo watches: empty until the author's first
      // modifying autosave, then each modified autosave's xml.
      mcpPromoXml: '',
      publishing: false,
      saveFailedTransientListener: null,
      saveRefusedListener: null,
      localCopyFailedListener: null,
      closeGuardOff: null,
      closeOutcomeOff: null,
      diagramXml: this.graphXml || '',
      // A macro published in Board mode before boardGraphXml existed stored
      // its body in graphXml. Seeding Board from '' opened those macros on a
      // blank canvas. Only the INITIAL mode gets the fallback: switching into
      // Board on a Diagram macro must still start an independent document.
      // An existing empty string is a real, empty Board document and is kept.
      boardXml: this.boardGraphXml
        ?? (editorMode === 'board' ? (this.graphXml || '') : ''),
      draftSaver: null,
      savedListener: null,
      draftScope: null,
      // True between Publish commit and its outcome (see publishCommittingListener).
      publishCommitting: false,
      publishCommittingListener: null,
      publishCommitFailedListener: null,
      restoreListener: null,
      messageListener: null,
      loadTicket: 0,
      iconLoader: createEditorIconLoader({ track: trackAnalyticsEvent }),
    };
  },
  created() {
    // Register the DrawIO postMessage listener BEFORE the iframe begins
    // loading. The iframe starts fetching as soon as the component
    // renders to the DOM, and DrawIO inside the iframe emits a one-shot
    // 'init' message when it's ready. If we wait until after `mounted()`
    // finishes its awaits (primeCloudId, loadDraft, …) the 'init' can
    // fire while no listener is attached — the message is dropped,
    // DrawIO stays waiting for a load action that never comes, and the
    // user sees an empty canvas. A subsequent Publish then writes that
    // empty canvas over the customer's real diagram (silent data loss).
    // autosave:1 tells DrawIO to postMessage an 'autosave' event (with the
    // current xml) on every model change. Without it DrawIO only speaks on the
    // explicit 'save', so the active mode's XML (and the AI auto-title watcher
    // + local draft saver + close-guard, which all consume these events) would
    // never see live edits. Confluence persistence is unaffected — that still
    // runs only on the 'save' event.
    const loadGraph = (xml) => this.loadIntoFrame(xml);
    this.messageListener = async ({ data }) => {
      if (!data) {
        console.warn('Empty message sent to drawio editor.');
        return;
      }
      const payload = (typeof data === 'string') && JSON.parse(data);

      if (payload.event === 'init') {
        // Telemetry: existing macro (customContentId set) but graphXml is
        // falsy at init — would have loaded EMPTY_GRAPH over real content
        // before the listener-relocation fix. Should fire ~zero times now;
        // any occurrences indicate a residual wipe-risk path (e.g.
        // decompress fail, partial customContent body) that needs handling.
        if (this.customContentId && !this.graphXml) {
          trackAnalyticsEvent('graph_editor_init_empty', {
            feature_area: 'macro',
            surface: 'editor',
            macro_type: 'graph',
            content_id: this.customContentId,
          });
        }
        const initialGraphXml = this.xmlForLoad();
        loadGraph(initialGraphXml);
        this.scheduleMountModeSwitch();
        this.finishPendingModeSwitch(initialGraphXml);
      }
      else if (payload.event === 'autosave') {
        this.drawioModified = !!payload.modified;
        if (payload.xml && this.drawioModified) this.mcpPromoXml = payload.xml;
        if (payload.xml) {
          this.setXmlForMode(this.editorMode, payload.xml);
          if (this.drawioModified && this.draftSaver && !this.publishCommitting) {
            this.draftSaver.save({
              code: payload.xml,
              title: this.$store?.state?.diagram?.title || '',
              graphEditorMode: this.editorMode,
            });
          }
        }
      }
      else if (payload.event === 'save') {
        // Figma 01.05: the saved diagram could not be loaded, so nothing in
        // this editor can be published. DrawIO still posts 'save' on
        // Cmd+S / Ctrl+S; leave the warning, its buttons and the title alone.
        if (this.loadFailed) return;
        this.drawioModified = false;
        // Persist the full <mxfile> wrapper so multi-page diagrams keep
        // every page. Previously we extracted the first <mxGraphModel>
        // and dropped every page after Page-1. Legacy records stored as
        // raw <mxGraphModel> still open — DrawIO's embed setFileData
        // and the GraphViewer used in the read path both accept either
        // <mxfile> or raw <mxGraphModel>.
        this.setXmlForMode(this.editorMode, payload.xml);
        await this.publishCurrent();
      }
      // Note: noExitBtn=1 in the iframe URL suppresses DrawIO's standalone
      // Exit button, so we no longer receive payload.event === 'exit'.
      // The Atlassian header X is the canonical close, and view.onClose
      // autosaves a draft via setupCloseGuard below.
    };
    window.addEventListener('message', this.messageListener);
  },

  beforeUnmount() {
    this.isUnmounted = true;
    clearFeedbackDock();
    this.mountTimers.forEach((id) => clearTimeout(id));
    this.closeGuardOff?.();
    this.closeOutcomeOff?.();
    this.draftSaver?.flush();
    if (this.savedListener) EventBus.$off('saved', this.savedListener);
    if (this.publishCommittingListener) EventBus.$off('publish-committing', this.publishCommittingListener);
    if (this.saveFailedTransientListener) EventBus.$off('save-failed-transient', this.saveFailedTransientListener);
    if (this.saveRefusedListener) EventBus.$off('save-refused', this.saveRefusedListener);
    if (this.localCopyFailedListener) EventBus.$off('local-copy-failed', this.localCopyFailedListener);
    dismissSaveFailureNotice();
    if (this.publishCommitFailedListener) EventBus.$off('publish-commit-failed', this.publishCommitFailedListener);
    if (this.restoreListener) EventBus.$off('draft-restore', this.restoreListener);
    if (this.messageListener) window.removeEventListener('message', this.messageListener);
  },
  async mounted() {
    // The feedback button sits in draw.io's footer strip (Diagram) or above
    // its zoom bar (Board), clear of the Format panel on the right edge.
    setFeedbackDock(graphFeedbackDock(this.editorMode));
    // Figma 01.05: say the saved diagram did not load and stop. DrawIO has
    // no Publish (iframeSrc); no drafts, draft offers or close guard — there
    // is nothing of the user's to keep in this editor.
    if (this.loadFailed) {
      showLoadFailedNotice({
        closeEditor: async () => (await getView()).close(),
        retry: reloadViewer,
      });
      return;
    }
    await primeCloudId();
    this.draftScope = this.draftScopeForMode(this.editorMode);
    this.draftSaver = makeDebouncedDraftSaver(this.draftScope, 500);
    // ADR-0013 release 3 is behind local-first-sync-enabled (division decision
    // 2026-12-05): flag OFF = release 2 draft rules and no P3 notice.
    this.localFirstOn = await isLocalFirstSyncEnabled();
    // Unmounted while the flag was read (editor closed): register nothing.
    if (this.$.isUnmounted) return;
    setLocalFirstDraftRules(this.localFirstOn);
    if (this.localFirstOn) {
      // ADR-0013 G1 (P3): said once per editor session.
      onDraftWriteFailed(() => this.showFailureNotice('draft-write-failed'));
    } else {
      // Release 2: no notice for a failed draft write.
      resetDraftWriteFailureNotice();
    }

    // Restore prompt if a newer draft exists in localStorage. Fall back to the
    // pre-Board unsuffixed key so drafts written by the deployed build are
    // still offered once, then cleared.
    const offered = await this.offerDraftForScope(this.draftScope, this.editorMode);
    if (!offered) {
      const legacyScope = this.legacyDraftScope();
      const legacyDraft = await loadDraft(legacyScope);
      if (legacyDraft) {
        const baseline = this.xmlForMode(this.editorMode) || '';
        const savedVersionUpdatedAt = getCachedSavedVersionUpdatedAt() ?? this.$store?.state?.diagram?.updatedAt;
        if (isDraftNewerThanSaved(legacyDraft, savedVersionUpdatedAt) && legacyDraft.code !== baseline) {
          EventBus.$emit('draft-available', { scope: this.draftScope, draft: legacyDraft });
        }
        await clearDraft(legacyScope);
      }
    }

    // view.onClose: synchronously persist the latest XML if dirty.
    this.closeGuardOff = setupCloseGuard(() => {
      if (this.publishCommitting) return;
      if (!this.drawioModified || !this.xmlForMode(this.editorMode)) return;
      const cloudId = getCachedCloudId();
      if (cloudId) {
        saveDraftSync(this.draftScope, cloudId, {
          code: this.xmlForMode(this.editorMode),
          title: this.$store?.state?.diagram?.title || '',
          graphEditorMode: this.editorMode,
        });
      }
    });

    // Close-without-save outcome (macro_create_cancelled / macro_edit_cancelled):
    // the Atlassian X is the only close control (noExitBtn=1 above), so this is
    // the only place a graph edit abandonment can be observed.
    this.closeOutcomeOff = registerEditorCloseTracking({
      getMacroType: () => 'graph',
      operationMode: this.$store?.state?.diagram?.id ? 'edit' : 'create',
      hadChanges: () => !!this.drawioModified,
    });

    // Clear draft after successful publish.
    const scopeBaseAtMount = this.draftScopeBase();
    // A publish writes both mode documents, so clear both drafts. Derive
    // them from ONE base captured at mount: draftScopeBase() reads
    // diagram.id, which the save itself populates on a brand-new macro, so
    // recomputing it here cleared `edit:<newId>:*` and orphaned the
    // `new:graph:*` drafts the session actually wrote.
    const publishedDraftScopes = () => {
      const scopes = [`${scopeBaseAtMount}:diagram`, `${scopeBaseAtMount}:board`, scopeBaseAtMount];
      if (this.draftScope && !scopes.includes(this.draftScope)) scopes.push(this.draftScope);
      return scopes;
    };
    this.savedListener = () => {
      this.draftSaver?.cancel();
      this.publishCommitting = false;
      publishedDraftScopes().forEach((scope) => clearDraft(scope));
    };
    EventBus.$on('saved', this.savedListener);

    // Publish saved the content and is about to call view.submit / view.close
    // (forge-graph-editor.ts), which can destroy this iframe before 'saved'
    // arrives. Clear synchronously and block every writer until the outcome.
    this.publishCommittingListener = () => {
      this.publishCommitting = true;
      this.draftSaver?.cancel();
      publishedDraftScopes().forEach((scope) => clearDraftSync(scope));
    };
    EventBus.$on('publish-committing', this.publishCommittingListener);

    // ADR-0013: the few failed Publishes that cannot commit a flagged macro
    // (a copied or legacy macro whose config already names content) keep the
    // editor open. Write the draft synchronously first; the neutral line
    // claims the changes are kept only when that write is proven.
    this.saveFailedTransientListener = () => {
      this.publishing = false;
      const kept = flushDraftForSaveFailure(this.draftScope, {
        code: this.xmlForMode(this.editorMode) || this.diagramXml || '',
        title: this.$store?.state?.diagram?.title || this.doc?.title || '',
        graphEditorMode: this.editorMode,
      });
      if (kept) showSyncFailedLine();
      else toast({ message: GENERIC_SAVE_FAILED_MESSAGE, duration: 5000 });
    };
    EventBus.$on('save-failed-transient', this.saveFailedTransientListener);

    // Release 3 only (forge-graph-editor.ts emits these with
    // local-first-sync-enabled ON), Figma 03.09. Refused (R1) claims the
    // changes are kept only when the draft write is proven; otherwise P3a.
    this.saveRefusedListener = () => {
      this.publishing = false;
      const kept = flushDraftForSaveFailure(this.draftScope, {
        code: this.xmlForMode(this.editorMode) || this.diagramXml || '',
        title: this.$store?.state?.diagram?.title || this.doc?.title || '',
        graphEditorMode: this.editorMode,
      });
      this.showFailureNotice(kept ? 'refused' : 'local-copy-failed');
    };
    EventBus.$on('save-refused', this.saveRefusedListener);
    this.localCopyFailedListener = () => {
      this.publishing = false;
      this.showFailureNotice('local-copy-failed');
    };
    EventBus.$on('local-copy-failed', this.localCopyFailedListener);


    // view.submit / view.close threw after commit: the macro still points at
    // the old content, so write the published XML back as the retry anchor.
    this.publishCommitFailedListener = () => {
      if (!this.publishCommitting) return;
      this.publishCommitting = false;
      const xml = this.xmlForMode(this.editorMode);
      const cloudId = getCachedCloudId();
      if (xml && cloudId) {
        saveDraftSync(this.draftScope, cloudId, {
          code: xml,
          title: this.$store?.state?.diagram?.title || '',
          graphEditorMode: this.editorMode,
        });
      }
    };
    EventBus.$on('publish-commit-failed', this.publishCommitFailedListener);

    // Restore handler: re-load the draft XML into the DrawIO iframe.
    this.restoreListener = (payload) => {
      if (payload?.scope !== this.draftScope || !payload?.draft) return;
      if (payload.draft.graphEditorMode && payload.draft.graphEditorMode !== this.editorMode) return;
      try {
        this.loadIntoFrame(payload.draft.code);
        if (payload.draft.title) this.$store.dispatch('updateTitle', payload.draft.title);
        this.drawioModified = true;
        this.setXmlForMode(this.editorMode, payload.draft.code);
        clearDraft(this.draftScope);
      } catch (e) {
        console.error('[draft-restore] graph restore failed', e);
      }
    };
    EventBus.$on('draft-restore', this.restoreListener);
  }
}
</script>
