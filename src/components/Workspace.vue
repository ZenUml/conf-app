<template>
  <div ref="workspaceRoot" class="workspace-container" :aria-busy="publishing">
    <div class="content h-screen flex flex-col" :inert="publishing || undefined" style="height: 100vh; overflow: hidden;">
      <div class="flex-shrink-0">
        <Header
          :open-api="openApi"
          :saved-diagram="savedDiagram"
          :pending-sync="pendingSync"
          :ai-chat-open="showAIChat"
          @toggle-ai-chat="toggleAIChat"
          @saving-change="publishing = $event"
          @template-gallery-visibility="templateGalleryOpen = $event"
          @ready-for-code="focusCodeEditor"
        />
      </div>
      <div class="workspace flex-grow split"
        :class="{ 'swagger-editor-workspace': openApi, 'code-editor-hidden': openApi && !showCodeEditor }"
        style="overflow: hidden; position: relative;">
        <div v-if="showAIChat" class="ai-chat-panel-container">
          <AIChatPanel
            :open="showAIChat"
            :code-visible="showCodeEditor"
            :diagram-type="macroType"
            :syntax-error="syntaxError"
            :syntax-repair-request-id="syntaxRepairRequestId"
            :current-code="currentCode"
            :diagram-title="diagramTitle"
            :diagramly-diagram-id="diagramlyDiagramId"
            @close="closeAIChat"
            @toggle-code="toggleCodeEditor"
            @apply-code="applyAIChatCode"
            @diagramly-diagram-bound="bindDiagramlyDiagram"
          />
        </div>
        <button
          v-if="showAIChat"
          type="button"
          class="ai-chat-workspace-backdrop"
          aria-label="Close AI chat"
          data-testid="ai-chat-backdrop"
          @click="closeAIChat"
        />
        <slot>
          <div
            class="workspace-main flex min-w-0 flex-1 split"
            :class="{ 'code-editor-hidden': !showCodeEditor }"
          >
            <div
              v-show="showCodeEditor"
              id="workspace-left"
              class="editor flex flex-col flex-grow"
              style="overflow: hidden;"
            >
              <div class="code-pane-scroll flex-grow overflow-auto" style="min-height: 0;">
                <editor ref="codeEditor"/>
              </div>
              <!-- MCP promo, editor tip (useEditorMcpPromo): docked under the
                   code after sustained manual typing. -->
              <div v-if="mcpShowTip" class="editor-mcp-tip-dock">
                <McpPromoCard
                  variant="tip"
                  title="Skip the typing — let Claude or Cursor write this diagram from your code."
                  cta-label="Connect MCP Server"
                  @cta="mcpOnCta('editor_tip')"
                  @dismiss="mcpOnDismiss('editor_tip')"
                />
              </div>
            </div>
            <div id="workspace-right" class="diagram min-w-0 overflow-auto" style="overflow: auto;">
              <DiagramPortal :hide-header="true" />
            </div>
          </div>
        </slot>
        <!-- MCP promo, new diagram (useEditorMcpPromo): over the preview
             while the starter code is untouched. -->
        <McpPromoCard
          v-if="mcpShowNewDiagramCard"
          :ref="mcpNewCardFeedbackClearance"
          class="editor-mcp-new-card"
          title="Start from your code"
          :body="openApi
            ? 'Let Claude, Cursor or VS Code draft this spec from your codebase, then paste it here.'
            : 'Let Claude, Cursor or VS Code draft this diagram from your codebase, then paste it here.'"
          cta-label="Generate with AI (MCP)"
          @cta="mcpOnCta('editor_new_diagram')"
          @dismiss="mcpOnDismiss('editor_new_diagram')"
        />
        <McpPromoCard
          v-else-if="openApi && mcpShowTip"
          :ref="mcpNewCardFeedbackClearance"
          class="editor-mcp-new-card"
          variant="tip"
          title="Skip the manual work — let Claude or Cursor write this from your code."
          cta-label="Connect MCP Server"
          @cta="mcpOnCta('editor_tip')"
          @dismiss="mcpOnDismiss('editor_tip')"
        />
        <!-- Own stacking layer: the code pane stacks above a plain z-index 6
             overlay, which left it undimmed and clickable behind the dialog. -->
        <div v-if="mcpDialogVisible" class="editor-mcp-dialog-layer">
        <ConnectMcpDialog
          :visible="mcpDialogVisible"
          :diagram-title="diagramTitle"
          :cloud-id="mcpDialogTarget.cloudId"
          :page-id="mcpDialogTarget.pageId"
          :content-id="mcpDialogTarget.contentId"
          :prompt="mcpDialogPrompt"
          @close="mcpCloseDialog"
          @copy="mcpOnCopied"
          @select-client="mcpOnClientSelected"
          @install="mcpOnInstall"
        />
        </div>
        <!-- The code panel's own toggle: one button, anchored to the corner
             the panel occupies, that both hides and shows it. It does not
             move or swap between states — only the chevron turns around and
             the tooltip names the next action — so the control is always
             exactly where it was last used. Not rendered while AI chat is
             open: that panel owns this pane's visibility then. -->
        <button
          v-if="!showAIChat && !mcpDialogVisible"
          type="button"
          class="code-panel-toggle"
          :aria-label="showCodeEditor ? 'Hide code panel' : 'Show code panel'"
          :aria-expanded="showCodeEditor ? 'true' : 'false'"
          :title="showCodeEditor ? 'Hide code panel' : 'Show code panel'"
          :aria-controls="openApi ? 'editor-wrapper' : 'workspace-left'"
          data-testid="code-panel-toggle"
          @click="toggleCodePanel('panel_button')"
        >
          <ChevronDoubleLeftIcon v-if="showCodeEditor" class="h-4 w-4" aria-hidden="true" />
          <ChevronDoubleRightIcon v-else class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div
        v-show="!showAIChat"
        id="syntax-error-box"
        class="sticky bottom-0 left-0 right-0 z-[1000] bg-white flex-shrink-0"
        style="position: sticky !important;"
      >
        <ForeignDialectHint v-if="!openApi" />
        <SyntaxErrorBox @request-ai-chat-repair="requestAIChatSyntaxRepair" />
      </div>
    </div>
    <MermaidInlineIntro
      v-if="mermaidIntro.intro.value"
      :type="mermaidIntro.intro.value.type"
      :workspace="workspaceRoot"
      :can-open="mermaidIntro.canOpen"
      @shown="mermaidIntro.onShown"
      @dismiss="mermaidIntro.onDismiss"
    />
  </div>
</template>

<script lang="ts">
  import '@/assets/code-panel-toggle.css'
  import Editor from '@/components/Editor/Editor.vue'
  import Split from 'split.js'
  import Header from "@/components/Header/Header.vue";
  import DiagramPortal from "@/components/DiagramPortal.vue";
  import { MERMAID_INLINE_EDIT_SURFACE } from '@/features/mermaidInlineEdit/ui/surface'
  import MermaidInlineIntro from '@/features/mermaidInlineIntro/MermaidInlineIntro.vue'
  import { useMermaidInlineIntro } from '@/features/mermaidInlineIntro/useMermaidInlineIntro'
  import SyntaxErrorBox from '@/components/SyntaxErrorBox.vue'
  import ForeignDialectHint from '@/components/ForeignDialectHint.vue'
  import AIChatPanel from '@/components/AIChat/AIChatPanel.vue'
  import ChevronDoubleLeftIcon from '@heroicons/vue/24/outline/ChevronDoubleLeftIcon'
  import ChevronDoubleRightIcon from '@heroicons/vue/24/outline/ChevronDoubleRightIcon'
  import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
  import type { CodePanelToggleTrigger } from '@/utils/analytics/catalog'
  import { DiagramType } from '@/model/Diagram/Diagram'
  import { getCodeFromDiagram, getStoreUpdateAction } from '@/model/Diagram/DiagramTypeConfig'
  import type { OpenApiDocument } from '@/components/OpenApi/document'
  import { computed, inject, ref, type PropType } from 'vue'
  import { useStore } from 'vuex'
  import { editorPaywallContinued } from '@/utils/paywall/editorContinueContext'
  import McpPromoCard from '@/components/AgentLink/McpPromoCard.vue'
  import ConnectMcpDialog from '@/components/AgentLink/ConnectMcpDialog.vue'
  import { useEditorMcpPromo } from '@/composables/agentLink/useEditorMcpPromo'
  import { useFeedbackClearance } from '@/features/feedback/feedbackDock'
  import { createPreviewClickTracker, type PreviewClickTracker } from '@/utils/viewport/previewClickTracker'

  // split.js reports pane sizes as percentages of the workspace width.
  //
  // A drag that ends with the code pane this narrow is a drag meant to close
  // it: what is left is a few unreadable columns plus a gutter with nothing
  // behind it, and the header button would still read "Hide code".
  const CODE_PANEL_COLLAPSE_AT_PERCENT = 6
  // A pane narrower than this is never remembered as the width to restore to
  // — reopening into a sliver looks broken. The gap between the two numbers
  // is deliberate: a pane dragged to 7-9% stays exactly where it was put,
  // but reopening after a collapse returns to the last width worth having.
  const MIN_RESTORABLE_CODE_PANEL_PERCENT = 10
  // How close to the left edge (in px) the gutter has to get before split.js
  // snaps the pane to its 0 minimum. Generous on purpose: this is the whole
  // "drag it away" gesture, and the pane is closed for real on drag end.
  const CODE_PANEL_SNAP_OFFSET_PX = 60
  // The diagram keeps a usable width wherever the gutter is dropped. Only the
  // code pane collapses; there is no symmetric "hide the diagram".
  const MIN_DIAGRAM_PANEL_PX = 200

  // Kept off the reactive instance: the tracker holds DOM listeners only.
  const previewClickTrackers = new WeakMap<object, PreviewClickTracker>()

  export default {
    name: 'Workspace',
    props: {
      openApi: Object as PropType<OpenApiDocument>,
      savedDiagram: Object,
      pendingSync: Boolean,
      msg: String
    },
    // Marks the Mermaid renderer below as the editor preview, the only
    // surface where a sequence diagram can be edited on the canvas.
    provide: { [MERMAID_INLINE_EDIT_SURFACE]: true },
    setup() {
      const store = useStore()
      // Here rather than in data(): the promo needs them to tell whether it is
      // on screen. Starter gallery open is emitted by Header.
      const showAIChat = ref(false)
      const templateGalleryOpen = ref(false)
      const promo = useEditorMcpPromo({
        diagramType: computed(() => store.state.diagram.diagramType),
        code: computed(() => getCodeFromDiagram(store.state.diagram, store.state.diagram.diagramType) || ''),
        diagramId: computed(() => store.state.diagram.id || undefined),
        // Figma 01.05: no "start from your code" offer over a saved diagram
        // that did not load.
        covered: computed(() => showAIChat.value || templateGalleryOpen.value || !!store.state.diagram.loadError),
      })
      const workspaceRoot = ref<HTMLElement | null>(null)
      const paywallContinued = inject(editorPaywallContinued, undefined)
      const mermaidIntro = useMermaidInlineIntro({
        workspace: workspaceRoot,
        mermaidCode: computed(() => store.state.diagram.diagramType === DiagramType.Mermaid
          ? store.state.diagram.mermaidCode ?? null : null),
        covered: computed(() => showAIChat.value || templateGalleryOpen.value
          || promo.dialogVisible.value || paywallContinued?.value === false),
      })
      // The new-diagram card holds the preview's bottom-right corner, where the
      // editor's feedback button also sits: lift the button above the card.
      const mcpNewCardFeedbackClearance = useFeedbackClearance()
      return {
        paywallContinued,
        workspaceRoot,
        mermaidIntro,
        mcpNewCardFeedbackClearance,
        showAIChat,
        templateGalleryOpen,
        mcpShowNewDiagramCard: promo.showNewDiagramCard,
        mcpShowTip: promo.showTip,
        mcpOnCta: promo.onCta,
        mcpOnDismiss: promo.onDismiss,
        mcpDialogVisible: promo.dialogVisible,
        mcpDialogTarget: promo.dialogTarget,
        mcpDialogPrompt: promo.dialogPrompt,
        mcpCloseDialog: promo.closeDialog,
        mcpOnCopied: promo.onCopied,
        mcpOnClientSelected: promo.onClientSelected,
        mcpOnInstall: promo.onInstall,
      }
    },
    data() {
      return {
        publishing: false,
        showCodeEditor: true,
        codeVisibleBeforeChat: true,
        syntaxRepairRequestId: 0,
        aiChatOpenedAt: 0,
        splitInstance: null as ReturnType<typeof Split> | null,
        // Last pane split the user actually had, so collapsing the code panel
        // (or opening AI chat, which also tears the split down) and coming back
        // restores their width instead of snapping to the 35/65 default.
        splitSizes: [35, 65] as number[],
      }
    },
    computed: {
      diagramType() {
        return this.$store.state.diagram.diagramType
      },
      macroType() {
        return this.openApi ? 'openapi' : this.diagramType
      },
      syntaxError() {
        return this.$store.state.error?.toString() || ''
      },
      currentCode() {
        return getCodeFromDiagram(this.$store.state.diagram, this.diagramType)
      },
      diagramTitle() {
        return this.$store.state.diagram.title || ''
      },
      diagramlyDiagramId() {
        return this.$store.state.diagram.metadata?.aiChat?.diagramlyDiagramId || ''
      },
    },
    watch: {
      diagramType(type) {
        if (type === DiagramType.Markdown && this.showAIChat) this.closeAIChat();
      },
      currentCode() {
        previewClickTrackers.get(this)?.notifySourceChanged()
      },
    },
    methods: {
      focusCodeEditor() {
        // Never behind a dialog that covers the editor.
        if (this.showAIChat || this.paywallContinued === false) return
        ;(this.$refs.codeEditor as { focusIfIdle?: () => void } | undefined)?.focusIfIdle?.()
      },
      // P6 measurement (editor_preview_element_clicked): clicks on elements of
      // the Mermaid/PlantUML preview and what the author does next. Rules in
      // utils/viewport/previewClickTracker.ts.
      startPreviewClickTracker() {
        const preview = this.$el?.querySelector?.('#workspace-right') as HTMLElement | null
        if (!preview) return
        previewClickTrackers.set(this, createPreviewClickTracker({
          preview,
          source: this.$el.querySelector('#workspace-left') as HTMLElement | null,
          macroType: () => this.diagramType || 'none',
          codePanelHidden: () => !this.showCodeEditor,
          track: (props) => trackAnalyticsEvent('editor_preview_element_clicked', {
            feature_area: 'macro',
            surface: 'editor',
            ...props,
          }),
        }))
      },
      toggleAIChat() {
        if (this.showAIChat) {
          this.closeAIChat()
          return
        }
        this.openAIChat('ai_prompt')
      },
      openAIChat(entryPoint: 'ai_prompt' | 'ai_repair') {
        if (this.diagramType === DiagramType.Graph || this.showAIChat) return
        this.destroySplit()
        this.codeVisibleBeforeChat = this.showCodeEditor
        this.showAIChat = true
        this.showCodeEditor = false
        this.aiChatOpenedAt = Date.now()
        trackAnalyticsEvent('ai_chat_opened', {
          feature_area: 'ai',
          surface: 'editor',
          macro_type: this.macroType || 'none',
          entry_point: entryPoint,
        })
      },
      requestAIChatSyntaxRepair() {
        if (this.diagramType === DiagramType.Graph) return
        this.openAIChat('ai_repair')
        this.syntaxRepairRequestId += 1
      },
      closeAIChat() {
        if (!this.showAIChat) return
        this.showAIChat = false
        this.showCodeEditor = this.openApi ? this.codeVisibleBeforeChat : true
        this.initializeSplit()
        trackAnalyticsEvent('ai_chat_closed', {
          feature_area: 'ai',
          surface: 'editor',
          macro_type: this.macroType || 'none',
          session_duration_ms: this.aiChatOpenedAt
            ? Math.max(0, Date.now() - this.aiChatOpenedAt)
            : 0,
          close_reason: 'user_closed',
        })
        this.aiChatOpenedAt = 0
      },
      toggleCodeEditor() {
        this.showCodeEditor = !this.showCodeEditor
        if (this.showCodeEditor) {
          this.initializeSplit()
          return
        }
        this.destroySplit()
      },
      // Every deliberate show/hide of the code pane funnels through here —
      // the header's Code button, the pane's footer button, and a gutter
      // dragged shut. Same pane as AI chat's "Hide code" toggle, but its own
      // event: this one is about giving the preview the full width while
      // authoring, not about what AI chat needs on screen.
      toggleCodePanel(trigger: CodePanelToggleTrigger) {
        this.toggleCodeEditor()
        trackAnalyticsEvent('editor_code_panel_toggled', {
          feature_area: 'macro',
          surface: 'editor',
          macro_type: this.macroType || 'none',
          interaction_state: this.showCodeEditor ? 'shown' : 'hidden',
          code_panel_trigger: trigger,
        })
      },
      collapseCodePanel(trigger: CodePanelToggleTrigger) {
        if (!this.showCodeEditor) return
        this.toggleCodePanel(trigger)
      },
      // split.js has already snapped the pane to zero width by the time this
      // runs (minSize 0 + snapOffset below); closing it here is what turns
      // that into a real collapsed state rather than an invisible pane still
      // holding a gutter.
      onSplitDragEnd(sizes: number[]) {
        if (!Array.isArray(sizes) || sizes.length !== 2) return
        if (sizes[0] <= CODE_PANEL_COLLAPSE_AT_PERCENT) {
          this.collapseCodePanel('gutter_drag')
          return
        }
        this.rememberSplitSizes(sizes)
      },
      applyAIChatCode(code: string) {
        const action = getStoreUpdateAction(this.diagramType)
        if (!action) return

        // The error belongs to the code being replaced. Clear it synchronously
        // so AI Chat cannot offer a repair for a stale validation result while
        // Editor.vue validates the new code in the background.
        this.$store.dispatch('updateError', null)
        this.$store.dispatch(action, code)
      },
      bindDiagramlyDiagram(diagramId: string) {
        this.$store.dispatch('updateMetadata', {
          ...(this.$store.state.diagram.metadata || {}),
          aiChat: {
            ...(this.$store.state.diagram.metadata?.aiChat || {}),
            diagramlyDiagramId: diagramId,
          },
        })
      },
      initializeSplit() {
        if (this.openApi || !this.showCodeEditor || !(window as any).split) return
        this.$nextTick(() => {
          if (!document.querySelector('#workspace-left') || !document.querySelector('#workspace-right')) return
          this.destroySplit()
          this.splitInstance = Split(['#workspace-left', '#workspace-right'], {
            sizes: this.splitSizes,
            // 0 lets the code pane be dragged all the way shut; the diagram
            // keeps a floor so the gutter never ends up pinned to the right.
            minSize: [0, MIN_DIAGRAM_PANEL_PX],
            // Snapping only applies to the collapsible side.
            snapOffset: [CODE_PANEL_SNAP_OFFSET_PX, 0],
            onDragEnd: this.onSplitDragEnd,
          })
        })
      },
      destroySplit() {
        if (this.splitInstance) {
          // getSizes() is the only place the dragged widths live — split.js
          // strips the inline styles on destroy(), so read them first.
          this.rememberSplitSizes(this.splitInstance.getSizes?.())
        }
        this.splitInstance?.destroy()
        this.splitInstance = null
      },
      rememberSplitSizes(sizes: number[] | undefined) {
        if (!Array.isArray(sizes) || sizes.length !== 2) return
        if (!sizes.every(size => Number.isFinite(size))) return
        // A collapsed (or nearly collapsed) pane is a state, not a width:
        // remembering it would restore the panel into an unusable sliver.
        if (sizes[0] < MIN_RESTORABLE_CODE_PANEL_PERCENT || sizes[1] <= 0) return
        this.splitSizes = sizes
      },
    },
    async mounted () {
      this.initializeSplit()
      this.startPreviewClickTracker()
    },
    beforeUnmount() {
      previewClickTrackers.get(this)?.dispose()
      previewClickTrackers.delete(this)
      this.destroySplit()
    },
    components: {
      DiagramPortal,
      Header,
      Editor,
      SyntaxErrorBox,
      ForeignDialectHint,
      AIChatPanel,
      ChevronDoubleLeftIcon,
      ChevronDoubleRightIcon,
      McpPromoCard,
      ConnectMcpDialog,
      MermaidInlineIntro,
    }
  }
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style>
/* MCP promo (useEditorMcpPromo). The tip docks under the code; the
   new-diagram card floats over the preview's bottom-right corner, below the
   Connect MCP dialog overlay (z-index 6). */
.editor-mcp-tip-dock {
  flex-shrink: 0;
  /* Bottom padding clears .code-panel-toggle, which floats over the pane's
     bottom-left corner. Background matches CodeMirror's dracula theme. */
  padding: 8px 12px 44px;
  background: #282A36;
}
.editor-mcp-dialog-layer {
  position: absolute;
  inset: 0;
  z-index: 40;
}
.editor-mcp-new-card {
  position: absolute;
  right: 24px;
  bottom: 24px;
  z-index: 5;
}
.split {
  display: flex;
  flex-direction: row;
}

.workspace-main {
  overflow: hidden;
}

.workspace-main.code-editor-hidden #workspace-right {
  width: 100% !important;
  flex: 1 1 auto;
}

#workspace-right {
  background-color: #f8f7f4;
  background-image: radial-gradient(circle, #d0cec7 1px, transparent 1px);
  background-size: 20px 20px;
  padding: 24px;
}

/* The editor preview is a fixed-height flex pane. Keep the chrome-less viewer
   in that pane so svg-pan-zoom receives a real viewport height instead of the
   browser's 150px default for an SVG whose viewBox has been removed. */
#workspace-right > .generic {
  display: flex;
  flex-direction: column;
  height: 100%;
}

#workspace-right > .generic > .screen-capture-content {
  flex: 1 1 auto;
  min-height: 0;
}

/* The toggle floats over the pane's bottom-left corner, so the source gets
   the same amount of trailing space and no line ends up under the button.
   The padding goes on CodeMirror's own content, not on the pane around it:
   put it on the pane and the gap falls outside .cm-editor, which is what
   paints the editor background, leaving a bare strip under the dark theme. */
.code-pane-scroll .cm-content {
  padding-bottom: 36px;
}

/* Stack the two controls over the source. Extra scroll room belongs to the
   editor text, never to a full-width footer under the workspace. */
.workspace-container:has(.error-restore-slot) .code-panel-toggle {
  bottom: 44px;
}
.workspace-container:has(.error-restore-slot) .code-pane-scroll .cm-content {
  padding-bottom: 72px;
}
.workspace-container:has(.error-restore-slot) .editor-mcp-tip-dock {
  padding-bottom: 80px;
}

.gutter {
  background-color: #eee;
  background-repeat: no-repeat;
  background-position: 50%;
}

.gutter.gutter-horizontal {
  cursor: col-resize;
  background-color: #e5e7eb;
  transition: background-color 0.15s ease;
  position: relative;
  width: 6px !important;
}

.gutter.gutter-horizontal:hover {
  background-color: #9ca3af;
}

/* Handle bar centred in the gutter */
.gutter.gutter-horizontal::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 3px;
  height: 32px;
  border-radius: 2px;
  background-color: #d1d5db;
  transition: background-color 0.15s ease;
}

.gutter.gutter-horizontal:hover::after {
  background-color: #6b7280;
}
</style>
